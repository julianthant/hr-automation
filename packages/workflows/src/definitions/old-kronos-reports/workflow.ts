import type { Page, Frame } from "playwright";
import type { Mutex } from "async-mutex";
import { existsSync } from "fs";
import { stat } from "fs/promises";
import { join } from "path";
import { z } from "zod";
import { defineWorkflow } from "../../registration.js";
import { log } from "@hr-automation/tracker/log";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import { loginToUKG } from "@hr-automation/systems/auth/login";
import { requireLogin } from "@hr-automation/browser/auth/require-login";
import {
  getGeniesIframe,
  searchEmployee,
  clickEmployeeRow,
  clickGoToReports,
  goBackToMain,
  setDateRange,
  oldKronosSelectors,
} from "@hr-automation/systems/old-kronos";
import { handleReportsPage } from "@hr-automation/systems/old-kronos/reports";
import { validateAndClean, verifyPdfMatch } from "./validate.js";
import {
  buildTrackerRow,
  TRACKER_PATH,
} from "./tracker.js";
import type { KronosTrackerRow } from "./tracker.js";
import { EmployeeIdSchema } from "./schema.js";
import { DEFAULT_WORKERS } from "./config.js";

interface KronosRuntime {
  trackerMutex: Mutex;
  reportMutex: Mutex;
  startDate: string;
  endDate: string;
  reportsDir: string;
  writeTracker: (row: KronosTrackerRow) => Promise<void>;
}

let runtime: KronosRuntime | null = null;

export function setKronosRuntime(r: KronosRuntime): void {
  runtime = r;
}

export function clearKronosRuntime(): void {
  runtime = null;
}

function requireRuntime(): KronosRuntime {
  if (!runtime) {
    throw new Error(
      "Kronos runtime not initialized — a dashboard-owned runner must call setKronosRuntime before the kernel launches",
    );
  }
  return runtime;
}

const dateRangeSet = new WeakSet<Page>();

async function ensureDateRangeSet(page: Page, iframe: Frame): Promise<void> {
  if (dateRangeSet.has(page)) return;
  const { startDate, endDate } = requireRuntime();
  await setDateRange(page, iframe, startDate, endDate);
  dateRangeSet.add(page);
}

export const KronosItemSchema = z.object({ employeeId: EmployeeIdSchema });
export type KronosItem = z.infer<typeof KronosItemSchema>;

const kronosSteps = ["searching", "extracting", "downloading"] as const;

export const KRONOS_REPORTS_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy =
  DEFAULT_WORKFLOW_RUNTIME_POLICY;

async function validateAndRecordTracker(
  employeeId: string,
  employeeName: string,
  reportsDir: string,
  logPrefix: string | undefined,
  writeTracker: (filePath: string, data: KronosTrackerRow) => Promise<void>,
): Promise<void> {
  const prefixed = (msg: string): string => (logPrefix ? `${logPrefix} ${msg}` : msg);
  const filename = employeeName
    ? `Time Detail_${employeeName} (${employeeId}).pdf`
    : `Time Detail_${employeeId}.pdf`;
  const dest = join(reportsDir, filename);

  if (!existsSync(dest)) {
    log.step(prefixed(`${employeeId} -> Done (file not found at expected path)`));
    await writeTracker(TRACKER_PATH, buildTrackerRow(
      employeeId, employeeName, "Done", "",
    ));
    return;
  }

  const { valid } = await validateAndClean(dest, employeeId);
  if (!valid) {
    log.step(prefixed(`${employeeId} -> No Data Returned (deleted)`));
    await writeTracker(TRACKER_PATH, buildTrackerRow(
      employeeId, employeeName, "Done", "No Data Returned",
    ));
    return;
  }

  const fileStat = await stat(dest);
  const sizeKb = Math.floor(fileStat.size / 1024);
  const verified = await verifyPdfMatch(dest, employeeName, employeeId);
  if (verified === "x") {
    log.success(prefixed(`${employeeId} -> OK (${sizeKb} KB) name='${employeeName}' [verified]`));
    await writeTracker(TRACKER_PATH, buildTrackerRow(
      employeeId, employeeName, "Done", "", true, verified,
    ));
  } else {
    log.error(prefixed(`${employeeId} -> MISMATCH: ${verified} — deleting wrong PDF`));
    try { await (await import("fs/promises")).unlink(dest); } catch (ignored) { void ignored; }
    await writeTracker(TRACKER_PATH, buildTrackerRow(
      employeeId, employeeName, "Failed", `Mismatch: ${verified}`,
    ));
  }
}

export const kronosReportsWorkflow = defineWorkflow({
  name: "kronos-reports",
  label: "Kronos Reports",
  archetype: "operation",
  inputSubject: "eid",
  code: "kr",
  category: "Timekeeping",
  iconName: "FileText",
  systems: [
    {
      id: "old-kronos",
      login: requireLogin(loginToUKG, "UKG authentication failed"),
    },
  ],
  authSteps: false,
  steps: kronosSteps,
  schema: KronosItemSchema,
  runtimePolicy: KRONOS_REPORTS_WORKFLOW_RUNTIME_POLICY,
  batch: {
    mode: "pool",
    poolSize: DEFAULT_WORKERS,
    preEmitPending: true,
  },
  detailFields: [
    { key: "name", label: "Employee" },
    { key: "id", label: "ID" },
  ],
  getName: (d) => d.name ?? "",
  getId: (d) => d.id ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({ kind: "report", value: input.employeeId }),
  handler: async (ctx, item) => {
    const { employeeId } = item;
    const rt = requireRuntime();
    const page = await ctx.page("old-kronos");

    ctx.updateData({ id: employeeId });

    const iframe = await getGeniesIframe(page);
    await ensureDateRangeSet(page, iframe);

    let employeeName = "";
    let earlyReturn = false;

    await ctx.step("searching", async () => {
      await searchEmployee(page, iframe, employeeId);
      const firstRow = oldKronosSelectors.employeeGrid.firstRow(iframe);
      const rowExists = await firstRow.count() > 0;
      const rowText = rowExists ? (await firstRow.innerText()).trim() : "";
      if (!rowExists || !rowText || !rowText.includes(employeeId)) {
        log.step(`[kronos-reports] ${employeeId} -> No matches were found on Kronos`);
        await rt.writeTracker(buildTrackerRow(
          employeeId, "", "Done", "No matches were found on Kronos",
        ));
        earlyReturn = true;
      }
    });
    if (earlyReturn) return;

    await ctx.step("extracting", async () => {
      const empName = await clickEmployeeRow(page, iframe, employeeId);
      if (empName === false) {
        log.step(`[kronos-reports] ${employeeId} -> Could not find row`);
        await rt.writeTracker(buildTrackerRow(
          employeeId, "", "Done", "Could not find row",
        ));
        earlyReturn = true;
        return;
      }
      employeeName = empName ?? "";
      ctx.updateData({ name: employeeName });
      log.step(`[kronos-reports] Employee name: ${employeeName}`);
    });
    if (earlyReturn) return;

    await ctx.step("downloading", async () => {
      const doReportFlow = async (): Promise<boolean> => {
        if (!(await clickGoToReports(page, iframe))) {
          log.step(`[kronos-reports] ${employeeId} -> Could not navigate to Reports`);
          await rt.writeTracker(buildTrackerRow(
            employeeId, employeeName, "Failed", "Could not navigate to Reports",
          ));
          await goBackToMain(page);
          throw new Error("Could not navigate to Reports");
        }
        await page.waitForTimeout(5_000);
        const ok = await handleReportsPage(page, employeeId, employeeName || null, rt.reportsDir);
        await goBackToMain(page);
        if (!ok) throw new Error("handleReportsPage failed");
        return true;
      };

      let success: boolean;
      try {
        success = await ctx.retry(
          async () => {
            const release = await rt.reportMutex.acquire();
            try {
              return await doReportFlow();
            } finally {
              release();
            }
          },
          {
            attempts: 2,
            backoffMs: 3_000,
            onAttempt: (attempt) => {
              log.step(`[kronos-reports] ${employeeId} -> Retrying Reports navigation (attempt ${attempt + 1})...`);
            },
          },
        );
      } catch {
        success = false;
      }

      if (success) {
        await validateAndRecordTracker(
          employeeId,
          employeeName,
          rt.reportsDir,
          "[kronos-reports]",
          (_filePath, data) => rt.writeTracker(data),
        );
      } else {
        log.error(`[kronos-reports] ${employeeId} -> Report failed`);
        await rt.writeTracker(buildTrackerRow(
          employeeId, employeeName, "Failed", "Report failed",
        ));
      }
    });
  },
});

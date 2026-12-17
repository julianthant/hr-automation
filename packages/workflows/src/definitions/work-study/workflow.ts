import { defineWorkflow } from "../../registration.js";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { buildCliAdapter } from "@hr-automation/runtime/cli-adapter";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { loginToNewKronos, loginToUCPath } from "@hr-automation/systems/auth/login";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import { NEW_KRONOS_URL, readLastTimecardWorkDate, toIsoDate } from "@hr-automation/systems/new-kronos/navigate";
import { lookupPersonInUcpath } from "../person-lookup/index.js";
import { buildWorkStudyPlan, type WorkStudyContext } from "./enter.js";
import { WorkStudyInputSchema, type WorkStudyInput } from "@hr-automation/contracts/inputs/work-study";

const workStudySteps = ["ucpath-auth", "active-status", "kronos-clock-in", "transaction"] as const;
const pacificDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric",
});

export const WORK_STUDY_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy =
  DEFAULT_WORKFLOW_RUNTIME_POLICY;

/**
 * Kernel definition for the work-study PayPath workflow.
 *
 * The dashboard supplies the employee ID, effective date, and optional dry-run flag.
 */
export const workStudyWorkflow = defineWorkflow({
  name: "work-study",
  label: "Work Study",
  archetype: "single",
  inputSubject: "eid",
  code: "ws",
  category: "Work Study",
  iconName: "Briefcase",
  systems: [
    { id: "ucpath", deferAuth: true },
    { id: "new-kronos", resetUrl: NEW_KRONOS_URL, deferAuth: true },
  ],
  authSteps: false,
  steps: workStudySteps,
  schema: WorkStudyInputSchema,
  runtimePolicy: WORK_STUDY_WORKFLOW_RUNTIME_POLICY,
  // PayPath receipts are stamped only after the submitted form verifies the job.
  detailFields: [
    { key: "name", label: "Employee", conditional: true },
    { key: "emplId", label: "Empl ID" },
    { key: "effectiveDate", label: "Effective Date" },
    { key: "emplRecord", label: "Empl Record" },
    { key: "hrStatus", label: "UCPath HR Status", conditional: true },
    { key: "activeStatus", label: "Actively Employed", conditional: true },
    { key: "auditTransactionNumber", label: "Audited PayPath Transaction ID", conditional: true },
    { key: "kronosThroughDate", label: "Kronos Through", conditional: true },
    { key: "lastClockInDate", label: "Last Kronos Clock-In", conditional: true },
    { key: "kronosStatus", label: "Kronos Clock-In Check", conditional: true },
    { key: "transactionNumber", label: "PayPath Transaction ID", conditional: true },
    { key: "requestStatus", label: "Request Status", conditional: true },
  ],
  getName: (d) => d.name ?? "",
  getId: (d) => d.emplId ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({ kind: "eid", value: input.emplId }),
  handler: async (ctx, input) => {
    const wsCtx: WorkStudyContext = {
      employeeName: "",
      captureDryRun: async (label) => {
        await ctx.screenshot({ kind: "form", label });
      },
    };

    // Surface input data to the dashboard before the first step fires.
    ctx.updateData({
      emplId: input.emplId,
      effectiveDate: input.effectiveDate,
      emplRecord: input.emplRecord,
      positionNumber: input.positionNumber,
      ...(input.dryRun ? { dryRun: true } : {}),
      ...(input.verifyOnly ? { verifyOnly: true } : {}),
      ...(input.auditTransactionNumber ? { auditTransactionNumber: input.auditTransactionNumber } : {}),
    });

    const checkClockIn = () => ctx.step("kronos-clock-in", async () => {
      const throughDate = pacificDate.format(new Date());
      ctx.updateData({ kronosThroughDate: throughDate });
      if (toIsoDate(input.effectiveDate) > toIsoDate(throughDate)) {
        throw new Error(`Work Study effective date ${input.effectiveDate} is after ${throughDate}`);
      }
      const page = await ctx.page("new-kronos");
      if (!await loginToNewKronos(page, ctx.workflowInstance, ctx.signal)) {
        throw new Error("New Kronos authentication failed");
      }
      const { lastClockInDate: clockIn } = await readLastTimecardWorkDate(page, input.emplId, input.effectiveDate, throughDate, async () => {
        await ctx.screenshot({
          kind: "form",
          label: "work-study-kronos-clock-in",
          systems: ["new-kronos"],
          centerSelector: ".emp-nav-id",
        });
      });
      const hasCurrentMonthClockIn = clockIn !== null && toIsoDate(clockIn).slice(0, 7) === toIsoDate(throughDate).slice(0, 7);
      ctx.updateData({
        lastClockInDate: clockIn ?? "None",
        kronosStatus: hasCurrentMonthClockIn ? "Current-month clock-in verified" : "No current-month clock-in",
      });
      return hasCurrentMonthClockIn;
    });

    if (input.auditTransactionNumber) {
      ctx.skipStep("ucpath-auth");
      ctx.skipStep("active-status");
      await checkClockIn();
      ctx.skipStep("transaction");
      return;
    }

    const page = await ctx.step("ucpath-auth", async () => {
      const page = await ctx.page("ucpath");
      if (!await loginToUCPath(page, ctx.workflowInstance, ctx.signal)) {
        throw new Error("UCPath authentication failed");
      }
      return page;
    });

    const assignment = await ctx.step("active-status", async () => {
      const { results: [result] } = await lookupPersonInUcpath(
        page,
        { kind: "by-eid", emplId: input.emplId },
        { assignment: { emplRecord: input.emplRecord, positionNumber: input.positionNumber } },
      );
      if (!result?.emplRecord || !/^\d+$/.test(result.emplRecord) || !result.positionNumber || !/^\d+$/.test(result.positionNumber)) {
        throw new Error(`Could not verify a UCPath assignment for EID ${input.emplId}`);
      }
      const hrStatus = result.hrStatus?.trim() ?? "";
      const active = /^active$/i.test(hrStatus);
      if (!active && !/^(inactive|terminated|separated)$/i.test(hrStatus)) {
        throw new Error(`Unrecognized UCPath HR status for EID ${input.emplId}, record ${result.emplRecord}: ${hrStatus || "(blank)"}`);
      }
      ctx.updateData({
        name: result.name,
        emplRecord: result.emplRecord,
        positionNumber: result.positionNumber,
        hrStatus,
        activeStatus: active ? "Y" : "N",
      });
      if (!active && !input.verifyOnly) {
        throw new Error(`UCPath shows ${hrStatus} for EID ${input.emplId}, record ${result.emplRecord}. PayPath was skipped.`);
      }
      return { emplRecord: result.emplRecord, positionNumber: result.positionNumber };
    });

    if (input.verifyOnly) {
      ctx.skipStep("kronos-clock-in");
      ctx.skipStep("transaction");
      return;
    }
    if (!await checkClockIn()) {
      ctx.skipStep("transaction");
      return;
    }
    await ctx.step("transaction", async () => {
      wsCtx.verifiedAssignment = assignment;
      const plan = buildWorkStudyPlan(input, await ctx.page("ucpath"), wsCtx);
      await plan.execute();
      ctx.updateData({
        name: wsCtx.employeeName,
        emplRecord: wsCtx.job?.emplRecord,
        positionNumber: wsCtx.job?.positionNumber,
        ...wsCtx.receipt,
      });
      if (wsCtx.receipt) {
        await ctx.screenshot({ kind: "form", label: "work-study-paypath-receipt" });
      }
      if (input.dryRun) {
        log.success("Dry run complete. The PayPath form was filled and Save and Submit was skipped.");
      }
    });
  },
});

/**
 * Internal adapter. Real runs delegate to the kernel.
 */
export async function runWorkStudy(input: WorkStudyInput): Promise<void> {
  try {
    await runWorkflow(workStudyWorkflow, input);
    log.success("Work study transaction completed successfully");
  } catch (err) {
    log.error(`Work study failed: ${errorMessage(err)}`);
    throw err;
  }
}

/**
 * Internal daemon-mode adapter. Dispatches a single work-study item through the
 * shared daemon queue instead of running an in-process single-item kernel
 * call: first call spawns a detached daemon (1 Duo), subsequent calls
 * enqueue + wake alive daemons.
 *
 * `runWorkStudy` above remains untouched so tests and internal scripts can
 * still run the work-study workflow directly without the daemon.
 */
export const runWorkStudyCli = buildCliAdapter<[string, string], WorkStudyInput>({
  workflow: workStudyWorkflow,
  emptyMessage: "runWorkStudyCli: emplId and effectiveDate are required",
  buildInputs: (emplId, effectiveDate) => (emplId && effectiveDate ? [{ emplId, effectiveDate }] : []),
  deriveItemId: (item) => item.emplId,
  buildPendingData: (item) => ({ emplId: item.emplId, effectiveDate: item.effectiveDate }),
});

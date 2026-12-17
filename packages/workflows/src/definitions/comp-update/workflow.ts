import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { PATHS, UCPATH_SMART_HR_URL } from "@hr-automation/services/config";
import { defineWorkflow } from "../../registration.js";
import { isAcceptedHdhDepartment } from "@hr-automation/domain/hdh/departments";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import { loginToNewKronos, loginToUCPath } from "@hr-automation/systems/auth/login";
import { requireLogin } from "@hr-automation/browser/auth/require-login";
import { NEW_KRONOS_URL, readLastTimecardWorkDate, toIsoDate } from "@hr-automation/systems/new-kronos/navigate";
import { readWorkforceJobHistory } from "@hr-automation/systems/ucpath/job-summary";
import { openPayPathJob, preparePayPathRateChange, submitPayPath } from "@hr-automation/systems/ucpath/paypath";
import { readPersonOrgAssignments } from "@hr-automation/systems/ucpath/person-org-summary";
import { runtimeDir, runtimeFilePath } from "@hr-automation/tracker/paths";
import { log } from "@hr-automation/tracker/log";
import { PREVIOUS_RATE, STDT_3_JOB_CODE, UPDATED_RATE } from "./config.js";
import { evaluateCompUpdateHistory } from "./eligibility.js";
import { CompUpdateInputSchema } from "@hr-automation/contracts/inputs/comp-update";

const steps = ["active-hdh-job", "workforce-job-summary", "kronos-hours", "prepare-paypath", "submit-paypath"] as const;

function readPriorReceipt(path: string) {
  let data: string;
  try {
    data = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const receipt = /^(P\d{6,})\n(Pending Approval|Approved)\n$/i.exec(data);
  if (!receipt) throw new Error("A previous Comp Update reached Save and Submit. Reconcile its outcome in UCPath before retrying.");
  return { transactionNumber: receipt[1], requestStatus: receipt[2] };
}

function verifyNoOtherEffectiveDate(trackerDir: string, jobKey: string, effectiveDate: string): void {
  let journalNames: string[];
  try {
    journalNames = readdirSync(runtimeDir(trackerDir));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const current = `${jobKey}${effectiveDate.replaceAll("/", "-")}.txt`;
  const other = journalNames.find((name) => name.startsWith(jobKey) && name.endsWith(".txt") && name !== current);
  if (other) {
    const priorReceipt = readPriorReceipt(runtimeFilePath(other, trackerDir));
    const previousDate = other.slice(jobKey.length, -4).replaceAll("-", "/");
    const transaction = priorReceipt ? ` ${priorReceipt.transactionNumber}` : "";
    throw new Error(`Existing Comp Update${transaction} is recorded for ${previousDate}. Reconcile it in UCPath before starting the request effective ${effectiveDate}.`);
  }
}

export const compUpdateWorkflow = defineWorkflow({
  name: "comp-update",
  label: "Comp Update",
  archetype: "single",
  inputSubject: "eid",
  code: "cu",
  category: "Payroll",
  iconName: "DollarSign",
  systems: [
    {
      id: "ucpath",
      login: requireLogin(loginToUCPath, "UCPath authentication failed"),
      resetUrl: UCPATH_SMART_HR_URL,
    },
    {
      id: "new-kronos",
      login: requireLogin(loginToNewKronos, "New Kronos authentication failed"),
      resetUrl: NEW_KRONOS_URL,
      deferAuth: true,
    },
  ],
  authSteps: false,
  steps,
  schema: CompUpdateInputSchema,
  runtimePolicy: DEFAULT_WORKFLOW_RUNTIME_POLICY,
  detailFields: [
    { key: "emplId", label: "Empl ID" },
    { key: "emplRecord", label: "Empl Record" },
    { key: "positionNumber", label: "Position" },
    { key: "stdt3StartDate", label: "STDT 3 Start" },
    { key: "effectiveDate", label: "Pay Increase Effective Date" },
    { key: "kronosThroughDate", label: "Kronos Through" },
    { key: "lastDateWorked", label: "Last Date Worked" },
    { key: "lastClockInDate", label: "Last Kronos Clock-In" },
    { key: "outcome", label: "Outcome" },
    { key: "transactionNumber", label: "PayPath Transaction ID" },
    { key: "requestStatus", label: "Request Status" },
  ],
  getName: ({ name = "" }) => name,
  getId: ({ emplId = "" }) => emplId,
  deriveItemId: (input) => input.emplId,
  operatorSubject: (input) => buildOperatorSubject({ kind: "eid", value: input.emplId }),
  handler: async (ctx, input) => {
    const { emplId, dryRun } = input;
    ctx.updateData({ emplId, ...(dryRun ? { dryRun: true } : {}) });
    const stop = (outcome: string, skipped: ReadonlyArray<typeof steps[number]>) => {
      log.step(outcome);
      ctx.updateData({ outcome });
      for (const step of skipped) ctx.skipStep(step);
    };
    const capture = async (label: string) => {
      await ctx.screenshot({ kind: "form", label, systems: ["ucpath"] });
    };

    const job = await ctx.step("active-hdh-job", async () => {
      const page = await ctx.page("ucpath");
      const { name, assignments } = await readPersonOrgAssignments(page, emplId);
      ctx.updateData({ name });
      const activeHdh = assignments.filter((row) =>
        /^(?:A|Active)$/i.test(row.hrStatus) && isAcceptedHdhDepartment(row.department));
      if (activeHdh.length > 1) throw new Error(`EID ${emplId} has multiple active HDH employment records`);
      const assignment = activeHdh[0];
      if (!assignment) return undefined;
      const { emplRecord, positionNumber, jobCode } = assignment;
      if (!/^\d+$/.test(emplRecord) || !/^\d{7,8}$/.test(positionNumber)) {
        throw new Error(`EID ${emplId} has an unreadable HDH employment record or position`);
      }
      ctx.updateData({ emplRecord, positionNumber });
      return { emplId, emplRecord, positionNumber, jobCode };
    });
    if (!job) {
      stop("No active HDH job", steps.slice(1));
      return;
    }

    const eligibility = await ctx.step("workforce-job-summary", async () => {
      const page = await ctx.page("ucpath");
      const rows = await readWorkforceJobHistory(page, emplId, job.emplRecord, capture);
      if (job.jobCode !== STDT_3_JOB_CODE && !rows.some((row) => row.jobCode === STDT_3_JOB_CODE)) {
        return { reason: "The HDH job is not STDT 3", effectiveDate: undefined };
      }
      const { reason, ...dates } = evaluateCompUpdateHistory(rows);
      ctx.updateData(dates);
      return { ...dates, reason: reason ?? (job.jobCode === STDT_3_JOB_CODE ? null : "The HDH job is not currently STDT 3") };
    });
    if (eligibility.reason) {
      stop(eligibility.reason, steps.slice(2));
      return;
    }
    const { effectiveDate } = eligibility;
    if (!effectiveDate) throw new Error(`Could not establish the Comp Update effective date for EID ${emplId}`);

    const today = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles", month: "2-digit", day: "2-digit", year: "numeric",
    }).format(new Date());
    if (toIsoDate(effectiveDate) > toIsoDate(today)) {
      stop("The 10-week effective date is in the future", steps.slice(2));
      return;
    }

    const { lastDateWorked, lastClockInDate } = await ctx.step("kronos-hours", async () => {
      const page = await ctx.page("new-kronos");
      if (!await loginToNewKronos(page, ctx.workflowInstance, ctx.signal)) {
        throw new Error("New Kronos authentication failed");
      }
      return readLastTimecardWorkDate(page, emplId, effectiveDate, today, async () => {
        await ctx.screenshot({
          kind: "form",
          label: "comp-update-kronos-work-history",
          systems: ["new-kronos"],
          centerSelector: ".emp-nav-id",
        });
      });
    });
    ctx.updateData({
      kronosThroughDate: today,
      lastDateWorked: lastDateWorked ?? "None",
      lastClockInDate: lastClockInDate ?? "None",
    });
    if (!lastDateWorked) {
      stop("Needs review: no worked hours from the effective date through today", steps.slice(3));
      return;
    }
    if (!lastClockInDate || toIsoDate(lastClockInDate).slice(0, 7) !== toIsoDate(today).slice(0, 7)) {
      stop("Needs review: no Kronos clock-in in the current month", steps.slice(3));
      return;
    }

    const trackerDir = ctx.trackerDir ?? PATHS.trackerDir;
    const jobKey = `comp-update-${emplId}-${job.emplRecord}-`;
    const recordPath = runtimeFilePath(`${jobKey}${effectiveDate.replaceAll("/", "-")}.txt`, trackerDir);
    if (!dryRun) verifyNoOtherEffectiveDate(trackerDir, jobKey, effectiveDate);
    const prior = dryRun ? undefined : readPriorReceipt(recordPath);
    if (prior) {
      ctx.updateData(prior);
      stop("Previously submitted", steps.slice(3));
      return;
    }

    await ctx.step("prepare-paypath", async () => {
      const page = await ctx.page("ucpath");
      await openPayPathJob(page, job);
      await preparePayPathRateChange(page, {
        effectiveDate,
        oldRate: PREVIOUS_RATE,
        newRate: UPDATED_RATE,
        comment: `Pay Increase to $18.25 based on 10 weeks in STDT 3 position effective ${effectiveDate.replace(/\b0(?=\d\/)/g, "")}.`,
      }, () => capture("comp-update-paypath-job-data"));
      if (dryRun) await capture("comp-update-paypath-additional-pay-data");
    });
    if (dryRun) {
      stop("Dry run complete", ["submit-paypath"]);
      return;
    }

    await ctx.step("submit-paypath", async () => {
      const page = await ctx.page("ucpath");
      mkdirSync(runtimeDir(trackerDir), { recursive: true, mode: 0o700 });
      // Reserve the employee/record/date before clicking so retries cannot repeat an uncertain submit.
      writeFileSync(recordPath, "Submit started\n", { flag: "wx", mode: 0o600, flush: true });
      const receipt = await submitPayPath(page, job);
      writeFileSync(recordPath, `${receipt.transactionNumber}\n${receipt.requestStatus}\n`, { mode: 0o600, flush: true });
      ctx.updateData({ ...receipt, outcome: "Submitted" });
      await capture("comp-update-paypath-submitted");
    });
  },
});

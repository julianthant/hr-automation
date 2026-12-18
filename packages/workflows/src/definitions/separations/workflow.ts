import { matchesSeparationJob, normalizeSeparationJobCode, type SeparationJob } from "@hr-automation/domain/separation-job";
import { SeparationInputSchema } from "@hr-automation/contracts/inputs/separations";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { defineWorkflow } from "../../registration.js";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import { isUcpathEmployeeId, normalizeEid } from "@hr-automation/domain/identity/eid";
import { displayPersonName } from "@hr-automation/domain/identity/person-name";
import {
  classifyNameSimilarity,
  correctNameSpelling,
} from "@hr-automation/domain/matching/match";
import { isAcceptedHdhDepartment } from "@hr-automation/domain/hdh/departments";
import { separationsStatusExtensions } from "@hr-automation/domain/separations-status";
import { buildIdentityApprovalPauseData } from "@hr-automation/domain/identity-approval";
import { personLookupWorkflow } from "../person-lookup/index.js";

import { requireLogin, requirePrepareLogin } from "@hr-automation/browser/auth/require-login";
import {
  kualiNavigateAndFill,
  kualiSubmitAndWaitForDuo,
  ucpathNavigateAndFill,
  ucpathSubmitAndWaitForDuo,
  newKronosNavigateAndFill,
  newKronosSubmitAndWaitForDuo,
} from "@hr-automation/systems/auth/login";
import { getTimekeeperName } from "@hr-automation/services/config";

import {
  isVoluntaryTermination,
  fillTimekeeperTasks,
  updateLastDayWorked,
  updateSeparationDate,
  updateEmployeeName,
  readTransactionNumber,
} from "@hr-automation/systems/kuali";
import type { KualiSeparationData } from "@hr-automation/systems/kuali";

import {
  scrollNewKronosTimecardToDate,
  NEW_KRONOS_URL,
} from "@hr-automation/systems/new-kronos";
import type { SeparationTimecardData } from "@hr-automation/systems/new-kronos";

import { getJobSummaryIdentity, readJobMatchingKualiTitle } from "@hr-automation/systems/ucpath";
import type { JobSummaryData } from "@hr-automation/systems/ucpath";

import {
  computeTerminationEffDate,
  computeSeparationDate,
  computeKronosDateRange,
  buildTerminationComments,
  buildDuplicateTerminationComment,
  getInitials,
  joinComments,
  todayMmDdYyyy,
  mapReasonCode,
  validateLastDayWorked,
} from "./schema.js";
import {
  KUALI_SPACE_URL,
  UC_VOL_TERM_TEMPLATE,
  UC_INVOL_TERM_TEMPLATE,
} from "./config.js";
import { UCPATH_SMART_HR_URL } from "@hr-automation/services/config";

import { runKualiExtract } from "./steps/kuali-extract.js";
import { runKronosSearch } from "./steps/kronos-search.js";
import { runTransactionCheck } from "./steps/transaction-check.js";
import { logSettledRejection } from "./settled.js";
import { runUcpathJobSummary } from "./steps/ucpath-job-summary.js";
import { runUcpathTransaction } from "./steps/ucpath-transaction.js";
import { runKualiFinalize } from "./steps/kuali-finalize.js";

const separationsSteps = [
  "kuali-extraction",
  "identity-check",
  "ucpath-job-summary",
  "kronos-search",
  "transaction-check",
  "ucpath-transaction",
  "kuali-finalization",
] as const;

export const SEPARATIONS_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy =
  DEFAULT_WORKFLOW_RUNTIME_POLICY;

export type SeparationEidResolution =
  | { status: "verified"; eid: string }
  | {
      status: "needs-approval";
      proposedEid: string;
      proposedName: string;
      proposedDepartment: string;
      proposedPayrollTitle: string;
    };

export async function resolveSeparationEid(
  ctx: Pick<Ctx<typeof separationsSteps, Record<string, unknown>>, "delegateTo">,
  kualiData: KualiSeparationData,
  jobSummary: { found: boolean; name: string },
): Promise<SeparationEidResolution> {
  const eidDigits = normalizeEid(kualiData.eid).length;

  if (!jobSummary.found && eidDigits >= 8) {
    throw new Error(
      `Workforce Job Summary found no record for "${kualiData.employeeName}" (EID "${kualiData.eid}") ` +
      `and the EID is a complete 8 digits — cannot verify the identity. ` +
      `Fix the EID/name in the Kuali form and retry.`,
    );
  }

  const reason = jobSummary.found
    ? `Job Summary name "${jobSummary.name}" does not match Kuali "${kualiData.employeeName}"`
    : `Job Summary found no record and the Kuali EID "${kualiData.eid}" is incomplete (${eidDigits} digits)`;
  log.warn(`[identity-check] ${reason} — delegating to person-lookup by name`);

  const result = await ctx.delegateTo(personLookupWorkflow, { name: kualiData.employeeName });
  const resolvedEid = result.status === "done" ? (result.data?.emplId ?? "") : "";

  if (!isUcpathEmployeeId(resolvedEid)) {
    throw new Error(
      `Could not verify the EID for "${kualiData.employeeName}" (Kuali EID "${kualiData.eid}") — ` +
      `person-lookup resolved no UCPath EID by name. Fix the name/EID in the Kuali form and retry.`,
    );
  }

  if (resolvedEid === kualiData.eid) {
    log.success(
      `[identity-check] person-lookup confirms EID ${kualiData.eid} for "${kualiData.employeeName}"`,
    );
    return { status: "verified", eid: kualiData.eid };
  }

  const data = (result.data ?? {});
  log.warn(
    `[identity-check] person-lookup resolved a DIFFERENT EID "${resolvedEid}" for ` +
    `"${kualiData.employeeName}" (Kuali EID "${kualiData.eid}") — PAUSING for operator approval ` +
    `(no silent override).`,
  );
  return {
    status: "needs-approval",
    proposedEid: resolvedEid,
    proposedName: typeof data.name === "string" ? data.name : "",
    proposedDepartment: typeof data.department === "string" ? data.department : "",
    proposedPayrollTitle: typeof data.payrollTitle === "string" ? data.payrollTitle : "",
  };
}

export const separationsWorkflow = defineWorkflow({
  name: "separations",
  label: "Kuali",
  archetype: "single",
  inputSubject: "kualiId",
  code: "se",
  category: "Separations",
  iconName: "UserMinus",
  systems: [
    {
      id: "kuali",
      prepareLogin: async (page) => {
        const prep = await kualiNavigateAndFill(page, KUALI_SPACE_URL);
        if (prep === false) throw new Error("Kuali prepareLogin failed");
      },
      login: async (page, instance, context) => {
        const ok = await kualiSubmitAndWaitForDuo(
          page,
          KUALI_SPACE_URL,
          instance,
          context?.abortSignal,
        );
        if (!ok) throw new Error("Kuali authentication failed");
      },
      resetUrl: KUALI_SPACE_URL,
    },
    {
      id: "new-kronos",
      prepareLogin: requirePrepareLogin(newKronosNavigateAndFill, "New Kronos prepareLogin failed"),
      login: requireLogin(newKronosSubmitAndWaitForDuo, "New Kronos authentication failed"),
      resetUrl: NEW_KRONOS_URL,
    },
    {
      id: "ucpath",
      prepareLogin: requirePrepareLogin(ucpathNavigateAndFill, "UCPath prepareLogin failed"),
      login: requireLogin(ucpathSubmitAndWaitForDuo, "UCPath authentication failed"),
      resetUrl: UCPATH_SMART_HR_URL,
    },
  ],
  steps: separationsSteps,
  schema: SeparationInputSchema,
  runtimePolicy: SEPARATIONS_WORKFLOW_RUNTIME_POLICY,
  statusExtensions: separationsStatusExtensions,
  presets: [
    {
      id: "transactions-only",
      label: "Transactions only",
      skipSteps: ["kronos-search", "ucpath-job-summary"],
      description:
        "Skips Kronos date verification and UCPath Job Summary. Assumes the Kuali form already has Last Day Worked, Separation Date, Dept, and Payroll Code filled correctly.",
    },
    {
      id: "skip-ucpath-transaction",
      label: "Skip UCPath transaction",
      skipSteps: ["transaction-check", "ucpath-transaction"],
      description:
        "Re-runs everything EXCEPT the UCPath Smart HR transaction: Kuali extraction, identity gate + Job Summary (dept/payroll re-fill), Kronos date verification, and Kuali finalization. Creates NO UCPath transaction and preserves the Transaction # already on the Kuali form (fails loud if the form has none). Use to redo the Kuali side after a fix.",
    },
  ],
  batch: {
    mode: "sequential",
    betweenItems: ["reset"],
  },
  matchKey: "eid",
  detailFields: [
    { key: "name",              label: "Employee",        editable: true, group: "Identity"                            },
    { key: "eid",               label: "EID",             editable: true, group: "Identity",     inputKind: "id"      },
    { key: "docId",             label: "Doc ID"                                                   },
    { key: "terminationType",   label: "Term Type"                                                },
    { key: "lastDayWorked",     label: "Last Day Worked", editable: true, group: "Dates",        inputKind: "date"    },
    { key: "separationDate",    label: "Separation Date", editable: true, group: "Dates",        inputKind: "date"    },
    { key: "departmentDescription", label: "Department"                                           },
    { key: "transactionNumber", label: "Txn #",           editable: true, group: "Transaction",  inputKind: "id"      },
    { key: "comments",          label: "Comments",        editable: true, displayInGrid: false, multiline: true, group: "Notes" },
    { key: "separationComment", label: "Termination Comment", displayInGrid: false, multiline: true },
  ],
  getName: (d) => d.name ?? "",
  getId: (d) => d.docId ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({ kind: "document", value: input.docId }),
  handler: async (ctx, input) => {
    const { docId } = input;

    ctx.updateData({ docId });

    const lastDayWorkedPrefilled =
      typeof ctx.data.lastDayWorked === "string"
      && (ctx.data.lastDayWorked).length > 0;
    const txnNumberPrefilled =
      typeof ctx.data.transactionNumber === "string"
      && (ctx.data.transactionNumber).length > 0;
    const presetSkippedTransaction =
      ctx.shouldSkipStep("ucpath-transaction") || ctx.shouldSkipStep("transaction-check");

    const prefilled = { ...ctx.data };
    let kualiData = await ctx.step("kuali-extraction", () => runKualiExtract(ctx, docId));
    if (kualiData.currentTask === 2) {
      if (!kualiData.completedTask1Transaction) throw new Error(`Kuali ${docId} is at Task 2 without a verified Task 1 transaction`);
      for (const step of separationsSteps) if (step !== "kuali-extraction") ctx.skipStep(step);
      ctx.updateData({ transactionNumber: kualiData.completedTask1Transaction, status: "Task 1 already complete; Task 2 untouched" });
      return;
    }
    const requiredKualiFields = txnNumberPrefilled
      ? (["name", "eid", "separationDate", "lastDayWorked"] as const)
      : (["name", "eid", "rawTerminationType", "separationDate", "lastDayWorked"] as const);
    if (requiredKualiFields.every(k => typeof prefilled[k] === "string" && prefilled[k].length > 0)) {
      kualiData = { ...kualiData,
        employeeName: displayPersonName(prefilled.name as string), eid: prefilled.eid as string,
        separationDate: prefilled.separationDate as string, lastDayWorked: prefilled.lastDayWorked as string,
        ...(typeof prefilled.rawTerminationType === "string" && prefilled.rawTerminationType ? { terminationType: prefilled.rawTerminationType } : {}),
      };
      ctx.updateData({ name: kualiData.employeeName, eid: kualiData.eid, separationDate: kualiData.separationDate, lastDayWorked: kualiData.lastDayWorked });
    }

    const approvedEid = typeof ctx.data.eidApproved === "string" ? ctx.data.eidApproved.trim() : "";
    const eidPreApproved = isUcpathEmployeeId(approvedEid);
    if (eidPreApproved && approvedEid !== kualiData.eid) {
      log.step(
        `[identity-check] Using operator-approved EID "${approvedEid}" ` +
        `(extraction read "${kualiData.eid}") — EID-approval review re-run`,
      );
      kualiData = { ...kualiData, eid: approvedEid };
      ctx.updateData({ eid: approvedEid });
    }

    validateLastDayWorked(kualiData.lastDayWorked, "Last Day Worked");
    validateLastDayWorked(kualiData.separationDate, "Separation Date");

    const isVol = isVoluntaryTermination(kualiData.terminationType);
    const kualiTermEffDate = computeTerminationEffDate(kualiData.separationDate);
    const ucpathReason = mapReasonCode(kualiData.terminationType);
    const template = isVol ? UC_VOL_TERM_TEMPLATE : UC_INVOL_TERM_TEMPLATE;
    const timekeeperName = getTimekeeperName();

    log.step(`Kuali extraction: Employee="${kualiData.employeeName}", EID="${kualiData.eid}", SepDate="${kualiData.separationDate}", Type="${kualiData.terminationType}"`);
    log.step(`Template: "${template}" — ${isVol ? "voluntary termination" : "involuntary termination"}`);
    log.step(`Reason code: Kuali type "${kualiData.terminationType}" → UCPath reason "${ucpathReason}"`);
    log.step(`Termination effective date (provisional): ${kualiTermEffDate} (Kuali separation date ${kualiData.separationDate} + 1 day)`);
    log.step(`Employee: ${kualiData.employeeName} | EID: ${kualiData.eid}`);
    log.step(`Type: ${kualiData.terminationType} (${isVol ? "VOL" : "INVOL"}) | Eff: ${kualiTermEffDate}`);

    let timecard: SeparationTimecardData = {
      lastPunchDate: null,
      sickDates: [],
      holidayDates: [],
    };
    let newKronosFound = false;

    const presetSkippedKronos = ctx.shouldSkipStep("kronos-search");
    const kronosSkippedByInput = lastDayWorkedPrefilled || presetSkippedKronos;

    const identitySkipped = txnNumberPrefilled || kronosSkippedByInput;

    let jobSummaryData: JobSummaryData | undefined;
    let jobSummaryFound = false;
    let jobSummaryName = "";
    if (!identitySkipped) {
      const ucpathPage = await ctx.page("ucpath");
      log.step("[UCPath] Fetching Workforce Job Summary (identity gate)...");
      const js = await getJobSummaryIdentity(ucpathPage, kualiData.eid, {
        separationDate: kualiData.separationDate,
        resolveJob: true,
        preferredEmplRecord: input.emplRecord,
        jobCodeHint: kualiData.jobCodeHint,
      });
      jobSummaryFound = js.found;
      jobSummaryName = js.name;
      jobSummaryData = js.data ?? undefined;
      log.step(
        `[Job Summary] ${jobSummaryFound ? `Found (name="${jobSummaryName}")` : "Not found"}`,
      );
    }

    const nameTier = jobSummaryFound
      ? classifyNameSimilarity(kualiData.employeeName, jobSummaryName)
      : "different";

    if (identitySkipped) {
      ctx.skipStep("identity-check");
      log.step(
        txnNumberPrefilled
          ? `[Step: identity-check] SKIPPED — txn # prefilled (UCPath already accepted EID '${kualiData.eid}'; no re-submit)`
          : `[Step: identity-check] SKIPPED — kronos-search skipped, no Job Summary gate (operator prefilled/asserted the data)`,
      );
    } else if (eidPreApproved) {
      ctx.skipStep("identity-check");
      log.success(
        `[Step: identity-check] SKIPPED — EID ${kualiData.eid} was operator-approved via the ` +
        `EID-approval review; trusted as given (no re-verification).`,
      );
    } else if (jobSummaryFound && nameTier === "same") {
      ctx.skipStep("identity-check");
      log.success(
        `[Step: identity-check] SKIPPED — Job Summary name "${jobSummaryName}" matches Kuali ` +
        `"${kualiData.employeeName}"; EID ${kualiData.eid} trusted (no person-lookup needed)`,
      );
    } else if (jobSummaryFound && nameTier === "similar") {
      await ctx.step("identity-check", async () => {
        const correctedName = correctNameSpelling(kualiData.employeeName, jobSummaryName);
        log.warn(
          `[identity-check] Job Summary name "${jobSummaryName}" is a close variant of Kuali ` +
          `"${kualiData.employeeName}" — trusting EID ${kualiData.eid}; correcting the Kuali name ` +
          `to "${correctedName}"`,
        );
        const kp = await ctx.page("kuali");
        await updateEmployeeName(kp, correctedName);
        kualiData = { ...kualiData, employeeName: correctedName };
        ctx.updateData({ name: correctedName });
      });
    } else {
      const resolution = await ctx.step("identity-check", () =>
        resolveSeparationEid(ctx, kualiData, { found: jobSummaryFound, name: jobSummaryName }),
      );
      if (resolution.status === "needs-approval") {
        ctx.skipStep("transaction-check");
        ctx.skipStep("ucpath-job-summary");
        ctx.skipStep("kronos-search");
        ctx.skipStep("ucpath-transaction");
        ctx.skipStep("kuali-finalization");
        ctx.updateData(buildIdentityApprovalPauseData({
          original: {
            eid: kualiData.eid,
            name: jobSummaryName,
            found: jobSummaryFound,
            department: jobSummaryData?.departmentDescription ?? "",
            payrollTitle: jobSummaryData?.jobDescription ?? "",
          },
          proposed: {
            eid: resolution.proposedEid,
            name: resolution.proposedName,
            department: resolution.proposedDepartment,
            payrollTitle: resolution.proposedPayrollTitle,
          },
        }));
        log.warn(
          `[identity-check] EID mismatch for "${kualiData.employeeName}": Kuali EID ${kualiData.eid}` +
          `${jobSummaryFound ? ` (UCPath "${jobSummaryName}")` : " (not found in UCPath)"} vs ` +
          `name-resolved EID ${resolution.proposedEid}` +
          `${resolution.proposedName ? ` ("${resolution.proposedName}")` : ""}. ` +
          `PAUSED — awaiting operator approval; the queue continues with other docs.`,
        );
        return;
      }
    }

    let separationJob: SeparationJob;
    {
      if (!jobSummaryData) {
        const js = await getJobSummaryIdentity(await ctx.page("ucpath"), kualiData.eid, {
          separationDate: kualiData.separationDate,
          resolveJob: true,
          preferredEmplRecord: input.emplRecord,
          jobCodeHint: kualiData.jobCodeHint,
        });
        if (!js.found || !js.data) throw new Error(`Cannot resolve the separation job for ${kualiData.eid}`);
        jobSummaryData = js.data;
      }
      const requestedJobCode = normalizeSeparationJobCode(kualiData.jobCodeHint);
      if (requestedJobCode && normalizeSeparationJobCode(jobSummaryData.jobCode) !== requestedJobCode) {
        log.warn(
          `[Job match] Workforce Job Summary opened ${jobSummaryData.jobCode || "no job code"} ` +
          `(${jobSummaryData.jobDescription || "no title"}) for EID ${kualiData.eid}, ` +
          `but the Kuali form asks for ${requestedJobCode}. Opening that employment record.`,
        );
        const matched = await readJobMatchingKualiTitle(await ctx.page("ucpath"), kualiData.eid, requestedJobCode);
        jobSummaryData = {
          ...jobSummaryData,
          emplRecord: matched.emplRecord,
          positionNumber: matched.positionNumber,
          jobCode: matched.jobCode,
          jobDescription: matched.jobDescription,
          deptId: matched.deptId,
          departmentDescription: matched.departmentDescription,
        };
        log.step(
          `[Job match] Kuali ${requestedJobCode} is record ${matched.emplRecord} position ${matched.positionNumber} ${matched.jobDescription}`,
        );
      }
      const { emplRecord, positionNumber, jobCode } = jobSummaryData;
      if (emplRecord === undefined || !positionNumber) throw new Error(`Missing employment record or position for ${kualiData.eid}`);
      separationJob = { emplRecord, positionNumber, jobCode };
      matchesSeparationJob(separationJob, separationJob);
      ctx.updateData({ emplRecord, positionNumber, jobCode, separationJobComment: kualiData.additionalComments });
    }

    const departmentDescription = jobSummaryData?.departmentDescription ?? "";
    const departmentKnown = departmentDescription.trim().length > 0;
    const departmentIsHdh =
      departmentKnown && isAcceptedHdhDepartment(departmentDescription);
    const nonHdhSkipsKronos = departmentKnown && !departmentIsHdh;
    const neverStartedSkipsKronos = kualiData.terminationType.trim() === "Never Started Employment";
    if (neverStartedSkipsKronos) {
      log.step(
        `[Kronos] Type of Termination is Never Started Employment — skipping the timecard check; using Kuali dates`,
      );
    } else if (nonHdhSkipsKronos) {
      log.step(
        `[Dept gate] "${departmentDescription}" is not HDH (Housing/Dining/` +
        `Hospitality) — skipping New Kronos timecard verification; dates fall ` +
        `back to the Kuali form`,
      );
    } else if (departmentIsHdh) {
      log.step(
        `[Dept gate] "${departmentDescription}" is HDH — running New Kronos timecard verification`,
      );
    }
    const kronosSkipped = kronosSkippedByInput || nonHdhSkipsKronos || neverStartedSkipsKronos;

    const hasUcpathFillData =
      !!jobSummaryData &&
      (!!jobSummaryData.departmentDescription || !!jobSummaryData.jobCode);
    const presetSkippedJobSummary = ctx.shouldSkipStep("ucpath-job-summary");
    if (input.dryRun || !hasUcpathFillData || presetSkippedJobSummary) {
      ctx.skipStep("ucpath-job-summary");
      log.step(
        input.dryRun
          ? `[Step: ucpath-job-summary] SKIPPED — dry run (no Kuali department fill)`
          : presetSkippedJobSummary
            ? `[Step: ucpath-job-summary] SKIPPED — run mode 'Transactions only' ` +
              `(operator asserts Kuali form has dept/payroll filled)`
            : lastDayWorkedPrefilled
              ? `[Step: ucpath-job-summary] SKIPPED — manual input from edit-data ` +
                `(lastDayWorked prefilled, no UCPath fetch ran)`
              : `[Step: ucpath-job-summary] SKIPPED — UCPath Job Summary returned no fillable data`,
      );
    } else {
      const kualiPageForDept = await ctx.page("kuali");
      await ctx.step("ucpath-job-summary", () =>
        runUcpathJobSummary(kualiPageForDept, jobSummaryData, kualiData.eid),
      );
      ctx.recordData([
        { direction: "read", field: "departmentDescription", label: "Department", value: jobSummaryData.departmentDescription, system: "UCPath Job Summary" },
        { direction: "read", field: "jobCode", label: "Payroll Title Code", value: jobSummaryData.jobCode, system: "UCPath Job Summary" },
        { direction: "read", field: "jobDescription", label: "Payroll Title", value: jobSummaryData.jobDescription, system: "UCPath Job Summary" },
        { direction: "write", field: "department", label: "Department", value: jobSummaryData.departmentDescription, system: "Kuali" },
        { direction: "write", field: "payrollTitle", label: "Payroll Title", value: jobSummaryData.jobDescription, system: "Kuali" },
      ]);
    }

    if (kronosSkipped) {
      ctx.skipStep("kronos-search");
      log.step(
        lastDayWorkedPrefilled
          ? `[Step: kronos-search] SKIPPED — using manual input from edit-data ` +
            `(lastDayWorked='${String(ctx.data.lastDayWorked)}' — Kronos verification not needed)`
          : presetSkippedKronos
            ? `[Step: kronos-search] SKIPPED — run mode 'Transactions only' ` +
              `(operator asserts Kuali dates are correct — using kualiData.lastDayWorked='${kualiData.lastDayWorked}')`
            : neverStartedSkipsKronos
              ? `[Step: kronos-search] SKIPPED — Type of Termination is Never Started Employment ` +
                `(no timecard — using Kuali dates, lastDayWorked='${kualiData.lastDayWorked}')`
              : `[Step: kronos-search] SKIPPED — department "${departmentDescription}" is not HDH ` +
                `(not timekept in New Kronos — using Kuali dates, lastDayWorked='${kualiData.lastDayWorked}')`,
      );
      const kp = await ctx.page("kuali");
      await fillTimekeeperTasks(kp, timekeeperName);
      log.success("[Kuali] Timekeeper name filled (kronos-search skip path)");
    } else {
      let kronosStart = "";
      let kronosEnd = "";
      const phase1 = await ctx.step("kronos-search", async () => {
        ({ startDate: kronosStart, endDate: kronosEnd } = computeKronosDateRange(kualiData.separationDate, todayMmDdYyyy()));
        ctx.updateData({ kronosStartDate: kronosStart, kronosEndDate: kronosEnd });
        log.step(
          `[New Kronos] Timecard window ${kronosStart} – ${kronosEnd} ` +
          `(1st of the month before Kuali separation ${kualiData.separationDate}, through today)`,
        );
        return runKronosSearch(ctx, kualiData, kronosStart, kronosEnd, timekeeperName);
      });
      if (phase1.newK.status === "fulfilled") {
        newKronosFound = phase1.newK.value.found;
        timecard = {
          lastPunchDate: phase1.newK.value.lastPunchDate,
          sickDates: phase1.newK.value.sickDates,
          holidayDates: phase1.newK.value.holidayDates,
        };
        if (newKronosFound && !timecard.lastPunchDate) {
          throw new Error(
            `[New Kronos] EID ${kualiData.eid} (doc ${input.docId}), range ${kronosStart} – ${kronosEnd}: ` +
            `no physical punch was found in the open timecard. Kuali Last Day Worked ` +
            `${kualiData.lastDayWorked} is unverified; check earlier timecards and correct the source dates. ` +
            `Not reusing or submitting a termination with unverified dates.`,
          );
        }
      } else {
        logSettledRejection("New Kronos", phase1.newK);
        throw new Error(
          `[New Kronos] Timecard read failed for EID ${kualiData.eid} (doc ${input.docId}): ` +
          `${errorMessage(phase1.newK.reason)}. Not reusing or submitting a termination with unverified dates.`,
          { cause: phase1.newK.reason },
        );
      }
      if (logSettledRejection("Kuali Timekeeper", phase1.kualiTimekeeper)) {
        throw new Error(
          `[Kuali] Timekeeper name fill FAILED for EID ${kualiData.eid} (doc ${input.docId}) — ` +
          `the separation form's required Timekeeper Name field was not filled. ` +
          `Not finalizing a form with a missing timekeeper name: ` +
          `${phase1.kualiTimekeeper.status === "rejected" ? errorMessage(phase1.kualiTimekeeper.reason) : "unknown"}`,
        );
      }
      log.step(
        `[New Kronos] ${newKronosFound ? "Found" : "Not found"} ` +
        `(lastPunch=${timecard.lastPunchDate ?? "none"}, ` +
        `sick=${timecard.sickDates.length}, holiday=${timecard.holidayDates.length})`,
      );
      ctx.recordData([
        { direction: "read", field: "lastPunchDate", label: "Last Physical Punch", value: timecard.lastPunchDate, system: "New Kronos" },
        { direction: "read", field: "sickDates", label: "Sick Days", value: timecard.sickDates, system: "New Kronos" },
        { direction: "read", field: "holidayDates", label: "Holiday Days", value: timecard.holidayDates, system: "New Kronos" },
      ]);
    }

    const lastDayWorked = timecard.lastPunchDate ?? kualiData.lastDayWorked;
    const ldwChanged =
      timecard.lastPunchDate != null && timecard.lastPunchDate !== kualiData.lastDayWorked;
    const noTimecardToDeriveFrom = kronosSkipped;
    const separationDate = noTimecardToDeriveFrom
      ? kualiData.separationDate
      : computeSeparationDate(lastDayWorked, timecard.sickDates, timecard.holidayDates);
    const separationDateChanged = separationDate !== kualiData.separationDate;
    const termEffDate = computeTerminationEffDate(separationDate);

    log.step(
      `[Dates] Last Day Worked = ${lastDayWorked}` +
      (ldwChanged
        ? ` (New Kronos last punch overrides Kuali '${kualiData.lastDayWorked}')`
        : ` (Kuali LDW — no Kronos override)`),
    );
    const hasLeave = timecard.sickDates.length > 0 || timecard.holidayDates.length > 0;
    const leaveExtendedSepDate = hasLeave && (
      (timecard.sickDates.length > 0 && timecard.sickDates[timecard.sickDates.length - 1] === separationDate) ||
      (timecard.holidayDates.length > 0 && timecard.holidayDates[timecard.holidayDates.length - 1] === separationDate)
    );
    log.step(
      `[Dates] Separation Date = ${separationDate}` +
      (noTimecardToDeriveFrom
        ? ` (Kuali Separation Date kept as-is — New Kronos not read, no timecard to derive from)`
        : leaveExtendedSepDate
          ? ` (last day paid — last day worked extended by sick/holiday leave; ` +
            `Kuali had '${kualiData.separationDate}')`
          : ` (= last day worked${hasLeave ? ", leave was on or before separation date" : ", no sick/holiday leave"}; Kuali had '${kualiData.separationDate}')`) +
      (separationDateChanged ? ` — will write back to Kuali` : ` — matches Kuali`),
    );
    log.step(`[Dates] Termination effective date = ${termEffDate} (separation date + 1 day)`);
    if (leaveExtendedSepDate) {
      log.step(
        `[Dates] Leave from timecard — sick=${timecard.sickDates.length} ` +
        `holiday=${timecard.holidayDates.length} (extends separation date + drives comment clause)`,
      );
    } else if (hasLeave) {
      log.step(
        `[Dates] Leave from timecard was on or before separation date (${separationDate}) — does not extend separation date or comment clause`,
      );
    }

    validateLastDayWorked(lastDayWorked, "Last Day Worked");
    validateLastDayWorked(separationDate, "Separation Date");
    const finalComments = buildTerminationComments(
      termEffDate, lastDayWorked, docId,
      {
        sickDates: timecard.sickDates,
        holidayDates: timecard.holidayDates,
        separationDate,
      },
    );
    let requestedTransaction = txnNumberPrefilled ? String(prefilled.transactionNumber) : "";
    if (presetSkippedTransaction && !requestedTransaction) {
      requestedTransaction = await readTransactionNumber(await ctx.page("kuali"));
      if (!requestedTransaction) throw new Error(`Run mode 'Skip UCPath transaction' for doc #${docId}: the Kuali form has NO Transaction Number and none was prefilled`);
    }
    let approvedDuplicateTxn = "";
    {
      const checkResult = await ctx.step("transaction-check", () =>
        runTransactionCheck(ctx, kualiData.eid, {
          dryRun: !!input.dryRun,
          separationDate: kualiData.separationDate,
          job: separationJob, effectiveDate: termEffDate, expectedComments: finalComments,
        }),
      );
      if (requestedTransaction && (
        (checkResult.status !== "pending-reused" && checkResult.status !== "approved")
        || checkResult.transactionNumber !== requestedTransaction
      )) {
        throw new Error(`Cannot reuse transaction ${requestedTransaction} for Kuali ${docId}: no matching verified job/date/comments receipt`);
      }
      if (checkResult.status === "pending-reused") {
        approvedDuplicateTxn = checkResult.transactionNumber;
        ctx.updateData({ transactionNumber: approvedDuplicateTxn, status: "Reusing matching pending termination" });
      }
      if (checkResult.status === "approved") {
        approvedDuplicateTxn = checkResult.transactionNumber;
        const dupComment = buildDuplicateTerminationComment(
          docId,
          getInitials(timekeeperName),
          todayMmDdYyyy(),
        );
        ctx.updateData({
          transactionNumber: approvedDuplicateTxn,
          comments: joinComments((ctx.data.comments as string | undefined) ?? "", dupComment),
        });
        ctx.recordData({
          direction: "write",
          field: "comments",
          label: "Duplicate-Termination Comment",
          value: dupComment,
          system: "Kuali",
          note: "Queued from approved transaction reuse — UCPath create skipped",
        });
        log.warn(
          `[transaction-check] Reusing APPROVED termination #${approvedDuplicateTxn} — ` +
          `ucpath-transaction will be skipped; duplicate-termination comment queued for Kuali`,
        );
      }
    }

    try {
      const newKronosPage = await ctx.page("new-kronos");
      await scrollNewKronosTimecardToDate(newKronosPage, lastDayWorked);
      await ctx.screenshot({
        kind: 'form',
        label: 'new-kronos-last-worked-date',
        systems: ['new-kronos'],
        centerSelector: '.ui-grid-viewport',
      });
    } catch (ignored) { void ignored; }

    ctx.updateData({ separationDate, terminationType: isVol ? "Vol" : "Invol" });

    if (input.dryRun) {
      ctx.skipStep("ucpath-transaction");
      ctx.skipStep("kuali-finalization");
      await ctx.screenshot({ kind: "form", label: "separations-dry-run-before-submit" });
      ctx.updateData({
        status: "Dry Run Complete",
        dryRun: true,
        terminationType: isVol ? "Vol" : "Invol",
        separationDate,
        lastDayWorked,
        terminationEffDate: termEffDate,
        deptId: jobSummaryData?.deptId ?? "",
        departmentDescription: jobSummaryData?.departmentDescription ?? "",
        jobCode: jobSummaryData?.jobCode ?? "",
        jobDescription: jobSummaryData?.jobDescription ?? "",
        foundInNewKronos: String(newKronosFound),
        separationComment: finalComments,
        transactionNumber: (ctx.data.transactionNumber) ?? "",
        comments: (ctx.data.comments) ?? "",
      });
      log.success(
        `DRY RUN: reached UCPath Smart HR transaction for doc #${docId} — ` +
        `Kuali writes, UCPath submit, and Kuali finalization all skipped ` +
        `(no UCPath transaction created, Kuali document not finalized)`,
      );
      return;
    }

    const kualiPage = await ctx.page("kuali");
    if (ldwChanged) {
      log.step(`[New Kronos] Last Day Worked differs from Kuali — updating:`);
      log.step(`  Last Day Worked: ${kualiData.lastDayWorked} → ${lastDayWorked}`);
      await updateLastDayWorked(kualiPage, lastDayWorked);
    } else {
      log.step("[Dates] No Last Day Worked change needed");
    }
    if (separationDateChanged) {
      log.step(`[Dates] Separation Date differs from Kuali — updating:`);
      log.step(`  Separation Date: ${kualiData.separationDate} → ${separationDate}`);
      await updateSeparationDate(kualiPage, separationDate);
    } else {
      log.step("[Dates] No Separation Date change needed");
    }

    let transactionNumber = approvedDuplicateTxn;
    let submittedWithoutTxnNumber = false;

    if (txnNumberPrefilled || approvedDuplicateTxn || presetSkippedTransaction) {
      ctx.skipStep("ucpath-transaction");
      log.step(
        txnNumberPrefilled
          ? `[Step: ucpath-transaction] SKIPPED — using manual input from edit-data ` +
            `(transactionNumber='${transactionNumber}' — UCPath submit not needed)`
          : approvedDuplicateTxn
            ? `[Step: ucpath-transaction] SKIPPED — reusing verified job termination ` +
              `(transactionNumber='${transactionNumber}' — UCPath create not needed)`
            : `[Step: ucpath-transaction] SKIPPED — run mode 'Skip UCPath transaction' ` +
              `(preserving transactionNumber='${transactionNumber}' from the Kuali form; no Smart HR submit)`,
      );
      ctx.updateData({ transactionNumber });
    } else {
    await ctx.step("ucpath-transaction", async () => {
      const result = await runUcpathTransaction(
        ctx,
        kualiData,
        termEffDate,
        ucpathReason,
        finalComments,
        template,
        transactionNumber,
        lastDayWorked,
        separationJob,
      );
      transactionNumber = result.transactionNumber;
      submittedWithoutTxnNumber = result.submittedWithoutTxnNumber;
    });

    if (submittedWithoutTxnNumber) {
      throw new Error(
        "Transaction submitted but transaction number could not be extracted — aborting before Kuali finalization writes empty value",
      );
    }
    }

    ctx.recordData({
      direction: "write",
      field: "transactionNumber",
      label: "Transaction #",
      value: transactionNumber,
      system: "UCPath Smart HR",
      ...(txnNumberPrefilled
        ? { note: "prefilled (edit-and-resume)" }
        : approvedDuplicateTxn
          ? { note: "reused approved duplicate" }
          : presetSkippedTransaction
            ? { note: "preserved from the Kuali form (run mode: Skip UCPath transaction)" }
            : {}),
    });

    await ctx.step("kuali-finalization", () =>
      runKualiFinalize(ctx, {
        kualiPage,
        kualiData,
        lastDayWorked,
        separationDate,
        ldwChanged,
        separationDateChanged,
        transactionNumber,
        finalTermEffDate: termEffDate,
        timekeeperName,
      }),
    );
    ctx.recordData([
      { direction: "write", field: "transactionNumber", label: "Transaction #", value: transactionNumber, system: "Kuali" },
      ...(ldwChanged
        ? [{ direction: "write" as const, field: "lastDayWorked", label: "Last Day Worked", value: lastDayWorked, system: "Kuali", note: `overrides Kuali '${kualiData.lastDayWorked}' (New Kronos last punch)` }]
        : []),
      ...(separationDateChanged
        ? [{ direction: "write" as const, field: "separationDate", label: "Separation Date", value: separationDate, system: "Kuali", note: `derived from timecard; Kuali had '${kualiData.separationDate}'` }]
        : []),
      { direction: "write" as const, field: "terminationEffDate", label: "Termination Eff. Date", value: termEffDate, system: "Kuali" },
    ]);

    ctx.updateData({
      terminationType: isVol ? "Vol" : "Invol",
      separationDate,
      lastDayWorked,
      terminationEffDate: termEffDate,
      deptId: jobSummaryData?.deptId ?? "",
      departmentDescription: jobSummaryData?.departmentDescription ?? "",
      jobCode: jobSummaryData?.jobCode ?? "",
      jobDescription: jobSummaryData?.jobDescription ?? "",
      foundInNewKronos: String(newKronosFound),
      separationComment: finalComments,
      transactionNumber,
      comments: (ctx.data.comments) ?? "",
    });

    if (!transactionNumber) {
      throw new Error(
        `No UCPath transaction number for doc #${docId} — the Smart HR submit failed, so ` +
        `the Kuali form was saved blank for manual entry. Create/enter the transaction number ` +
        `manually, then retry.`,
      );
    }

    log.success(`=== Separation complete for doc #${docId} ===`);
  },
});

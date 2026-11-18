import {
  defineWorkflow,
  runWorkflow,
} from "../../core/index.js";
import { buildCliAdapter } from "../../core/cli-adapter.js";
import { log } from "../../utils/log.js";
import { errorMessage } from "../../utils/errors.js";
import { loginToUCPath } from "../../infra/auth/login.js";
import { requireLogin } from "../../infra/auth/require-login.js";
import { buildOperatorSubject } from "../../domain/operator-subject.js";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "../../domain/workflow-runtime/default-policy.js";
import type { WorkflowRuntimePolicy } from "../../domain/workflow-runtime/types.js";
import { buildWorkStudyPlan, type WorkStudyContext } from "./enter.js";
import { WorkStudyInputSchema, type WorkStudyInput } from "./schema.js";

const workStudySteps = ["ucpath-auth", "transaction"] as const;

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
    {
      id: "ucpath",
      login: requireLogin(loginToUCPath, "UCPath authentication failed"),
    },
  ],
  authSteps: false,
  steps: workStudySteps,
  schema: WorkStudyInputSchema,
  runtimePolicy: WORK_STUDY_WORKFLOW_RUNTIME_POLICY,
  // PayPath receipts are stamped only after the submitted form verifies the job.
  detailFields: [
    { key: "name", label: "Employee" },
    { key: "emplId", label: "Empl ID" },
    { key: "effectiveDate", label: "Effective Date" },
    { key: "emplRecord", label: "Empl Record" },
    { key: "transactionNumber", label: "PayPath Transaction ID" },
    { key: "requestStatus", label: "Request Status" },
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
    });

    // Step 1: auth — Session already kicked off loginToUCPath; we just
    // announce the phase for the dashboard, then let the first ctx.page()
    // call below block until that auth promise resolves. markStep is the
    // announce-only variant of step — no body to wrap.
    ctx.markStep("ucpath-auth");
    await ctx.page("ucpath");

    // Step 2: execute the PayPath transaction plan.
    await ctx.step("transaction", async () => {
      const page = await ctx.page("ucpath");
      const plan = buildWorkStudyPlan(input, page, wsCtx);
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

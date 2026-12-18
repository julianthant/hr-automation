import { defineWorkflow } from "../../registration.js";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { buildCliAdapter } from "@hr-automation/runtime/cli-adapter";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { loginToUCPath, loginToACTCrm } from "@hr-automation/systems/auth/login";
import { todayMmDdYyyy } from "@hr-automation/domain/dates";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { rootQueueTitleData } from "@hr-automation/domain/queue-title";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import { oathSignatureStatusExtensions } from "@hr-automation/domain/oath-signature-status";
import {
  buildOathSignaturePlan,
  returnToSearchForNextItem,
  type OathSignatureContext,
} from "./enter.js";
import { verifyOathInCrm, decideCrmGate, type CrmGateDecision } from "./crm-verify.js";
import {
  OathSignatureInputSchema,
  type OathSignatureInput,
  type OathSignerInput,
} from "@hr-automation/contracts/inputs/oath-signature";

export function asMmDdYyyy(value: unknown): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (s.length === 0) return "";
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) {
    throw new Error(
      `Oath signature date "${s}" is not M/D/YYYY — fix the Signature Date value (it will NOT be silently ignored)`,
    );
  }
  return `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${m[3]}`;
}

export function isForceVerifiedOverride(value: unknown): boolean {
  const s = typeof value === "string" ? value.trim() : "";
  if (s.length === 0) return false;
  return (
    /^(verified|verify|override|yes|true|approved|confirm|confirmed|force)$/i.test(s) ||
    /^verified\s*\(/i.test(s)
  );
}

export const OATH_SIGNATURE_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy = {
  ...DEFAULT_WORKFLOW_RUNTIME_POLICY,
  memberRow: {
    titleSource: "person",
  },
  delegation: {
    ...DEFAULT_WORKFLOW_RUNTIME_POLICY.delegation,
    alwaysOperationDelegatedMembers: true,
    alwaysOperationInputRun: true,
  },
};

const WORKFLOW = "oath-signature";
const oathSignatureSteps = ["crm-verify", "ucpath-auth", "transaction"] as const;

export const oathSignatureWorkflow = defineWorkflow({
  name: WORKFLOW,
  label: "Oath Signature",
  archetype: "single",
  inputSubject: "eid",
  code: "os",
  category: "Onboarding",
  iconName: "ClipboardSignature",
  systems: [
    {
      id: "crm",
      deferAuth: true,
    },
    {
      id: "ucpath",
      deferAuth: true,
    },
  ],
  authSteps: false,
  steps: oathSignatureSteps,
  schema: OathSignatureInputSchema,
  runtimePolicy: OATH_SIGNATURE_WORKFLOW_RUNTIME_POLICY,
  statusExtensions: oathSignatureStatusExtensions,
  queueTitle: { kind: "single" },
  batch: {
    mode: "sequential",
    preEmitPending: true,
    betweenItems: ["reset"],
  },
  matchKey: "emplId",
  detailFields: [
    { key: "name", label: "Employee", conditional: true },
    { key: "emplId", label: "Empl ID", editable: true, inputKind: "id", group: "Employee" },
    { key: "crmOnboarding", label: "CRM Onboarding", conditional: true, editable: true, group: "Verification" },
    { key: "date", label: "Signature Date", conditional: true, editable: true, inputKind: "date", group: "Verification" },
    { key: "signatureTime", label: "Signature Time", conditional: true },
  ],
  initialData: (input) => ({
    emplId: input.emplId,
    ...(input.name ? { name: input.name } : {}),
  }),
  getName: (d) => {
    if (d && typeof d === "object") {
      const r = d as Record<string, unknown>;
      if (typeof r.name === "string") return r.name;
    }
    return "";
  },
  getId: (d) => {
    if (d && typeof d === "object") {
      const r = d as Record<string, unknown>;
      if (typeof r.emplId === "string") return r.emplId;
    }
    return "";
  },
  operatorSubject: (input) =>
    buildOperatorSubject({
      kind: "eid",
      value: input.emplId,
    }),
  handler: async (ctx, input) => {
    await runSignerBranch(ctx, input);
  },
});

async function runSignerBranch(
  ctx: Parameters<typeof oathSignatureWorkflow.config.handler>[0],
  input: OathSignerInput,
): Promise<void> {
  const oathCtx: OathSignatureContext = {
    employeeName: input.name ?? "",
    alreadyHasOath: false,
    oathDate: "",
    existingOathDate: "",
  };

  const data = ctx.data;
  const effectiveEmplId =
    (typeof data.emplId === "string" && data.emplId.trim()) || input.emplId;
  const effectiveName =
    (typeof data.name === "string" ? data.name.trim() : "") || (input.name ?? "");
  const dateOverride = asMmDdYyyy(data.date) || asMmDdYyyy(input.date);
  const forceVerified = isForceVerifiedOverride(data.crmOnboarding);

  ctx.updateData({
    emplId: effectiveEmplId,
    ...(effectiveName ? { name: effectiveName } : {}),
    ...(dateOverride ? { date: dateOverride } : {}),
    ...(input.dryRun ? { dryRun: true } : {}),
  });
  oathCtx.employeeName = effectiveName;

  let gate: CrmGateDecision | null = null;
  if (forceVerified) {
    ctx.skipStep("crm-verify");
    const label =
      typeof data.crmOnboarding === "string" && data.crmOnboarding.trim()
        ? data.crmOnboarding.trim()
        : "Verified (override)";
    ctx.updateData({ crmOnboarding: label });
    log.step(`CRM check bypassed via Edit Data override for ${effectiveEmplId}.`);
  } else {
    gate = await ctx.step("crm-verify", async (): Promise<CrmGateDecision> => {
      const crmPage = await ctx.page("crm");
      const ok = await loginToACTCrm(crmPage, ctx.workflowInstance, ctx.signal);
      if (!ok) throw new Error("ACT CRM authentication failed");
      const verification = await verifyOathInCrm(
        crmPage,
        effectiveEmplId,
        effectiveName || undefined,
      );
      const decision = decideCrmGate(verification);
      ctx.updateData({
        crmOnboarding: decision.crmOnboarding,
        ...(decision.signedTime ? { signatureTime: decision.signedTime } : {}),
      });
      return decision;
    });

    if (gate.skip) {
      ctx.updateData({
        skipped: "true",
        skipReason: gate.skipReason ?? "Skipped",
        status: `Skipped (${gate.skipReason ?? "no CRM record"})`,
      });
      ctx.skipStep("ucpath-auth");
      ctx.skipStep("transaction");
      log.success(
        `Skipped ${effectiveEmplId}${effectiveName ? ` (${effectiveName})` : ""} — ${gate.skipReason}.`,
      );
      return;
    }
  }

  const crmSignedDate = gate ? asMmDdYyyy(gate.signedDate) : "";
  const effectiveDate = dateOverride || crmSignedDate;

  const page = await ctx.page("ucpath");
  await ctx.step("ucpath-auth", async () => {
    const ok = await loginToUCPath(page, undefined, ctx.signal);
    if (!ok) throw new Error("UCPath authentication failed");
  });

  const shot = (label: string): Promise<void> =>
    ctx.screenshot({ kind: "form", label, systems: ["ucpath"] }).then(() => undefined);

  await ctx.step("transaction", async () => {
    const planInput: OathSignerInput = {
      ...input,
      emplId: effectiveEmplId,
      date: effectiveDate || undefined,
    };

    let dryRunProofCaptured = false;
    const plan = buildOathSignaturePlan(planInput, page, oathCtx, {
      onProfileLoaded: () => shot("oath-signature-profile"),
      onOathStaged: () => shot("oath-signature-oath-entered"),
      beforeCommit: async () => {
        await shot("oath-signature-dry-run-pre-save");
        dryRunProofCaptured = true;
      },
      onSaved: () => shot("oath-signature-saved"),
    });
    await plan.execute();

    if (oathCtx.employeeName) {
      ctx.updateData({ name: oathCtx.employeeName });
    }

    const recordedDate = oathCtx.alreadyHasOath
      ? effectiveDate || oathCtx.existingOathDate
      : oathCtx.oathDate || effectiveDate || todayMmDdYyyy();
    if (recordedDate) {
      ctx.updateData({ date: recordedDate });
    }

    if (oathCtx.alreadyHasOath) {
      ctx.updateData({
        skipped: "true",
        skipReason: "Oath already on file",
        status: "Skipped (Existing Oath)",
      });
      log.success(
        `Skipped ${effectiveEmplId}${oathCtx.employeeName ? ` (${oathCtx.employeeName})` : ""} — oath already on file${recordedDate ? ` (${recordedDate})` : ""}.`,
      );
      return;
    }

    if (input.dryRun) {
      ctx.updateData({
        status: "Dry Run Complete",
        dryRunProofCaptured: String(dryRunProofCaptured),
      });
      log.success(
        `Dry run complete for ${effectiveEmplId}${oathCtx.employeeName ? ` (${oathCtx.employeeName})` : ""} — UCPath Save was skipped.`,
      );
      return;
    }

    log.success(
      `Oath signature added for ${effectiveEmplId}${oathCtx.employeeName ? ` (${oathCtx.employeeName})` : ""}${recordedDate ? ` (${recordedDate})` : ""}.`,
    );
  });

  await returnToSearchForNextItem(page).catch(() => {});
}

export async function runOathSignature(
  input: OathSignatureInput,
): Promise<void> {
  try {
    await runWorkflow(oathSignatureWorkflow, input);
    log.success("Oath signature workflow completed");
  } catch (err) {
    log.error(`Oath signature failed: ${errorMessage(err)}`);
    throw err;
  }
}

function buildOathSignaturePendingData(item: OathSignatureInput): Record<string, string> {
  const parentSubject = item.parentSubject;
  const queueFields = parentSubject ? rootQueueTitleData(parentSubject) : {};
  return {
    emplId: item.emplId,
    ...(item.name ? { name: item.name } : {}),
    ...(item.date ? { date: item.date } : {}),
    ...(item.dryRun ? { dryRun: "true" } : {}),
    __name: item.name ?? item.emplId,
    __id: item.emplId,
    ...queueFields,
  };
}

export type OathSignatureCliInput = OathSignatureInput;

export const runOathSignatureCli = buildCliAdapter<[OathSignatureCliInput[]], OathSignatureInput>({
  workflow: oathSignatureWorkflow,
  emptyMessage: "runOathSignatureCli: no inputs provided",
  buildInputs: (inputs) => inputs,
  deriveItemId: (input) => input.emplId,
  buildPendingData: (input) => buildOathSignaturePendingData(input),
});

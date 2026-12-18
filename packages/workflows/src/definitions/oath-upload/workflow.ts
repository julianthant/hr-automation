import { defineWorkflow } from "../../registration.js";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { buildCliAdapter } from "@hr-automation/runtime/cli-adapter";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import { OathUploadInputSchema, type OathUploadInput } from "./schema.js";
import { oathUploadHandler, oathUploadSteps } from "./handler.js";

export const OATH_UPLOAD_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy = {
  ...DEFAULT_WORKFLOW_RUNTIME_POLICY,
  rowActions: DEFAULT_WORKFLOW_RUNTIME_POLICY.rowActions.map((action) =>
    action.kind === "cancel"
      ? { ...action, scope: "tree" as const, label: "Cancel workflow tree" }
      : action,
  ),
};

const WORKFLOW = "oath-upload";

export { oathUploadSteps, type OathUploadSteps } from "./handler.js";

export const oathUploadWorkflow = defineWorkflow({
  name: WORKFLOW,
  label: "Oath Upload",
  archetype: "single",
  inputSubject: "pdf",
  code: "ou",
  category: "Onboarding",
  iconName: "UploadCloud",
  systems: [
    {
      id: "servicenow",
      deferAuth: true,
    },
  ],
  authSteps: false,
  steps: oathUploadSteps,
  schema: OathUploadInputSchema,
  runtimePolicy: OATH_UPLOAD_WORKFLOW_RUNTIME_POLICY,
  batch: {
    mode: "sequential",
    preEmitPending: true,
    betweenItems: ["reset"],
  },
  detailFields: [
    { key: "pdfOriginalName", label: "PDF" },
    { key: "signerCount",     label: "Signers" },
    { key: "ticketNumber",    label: "HR ticket #" },
    { key: "submittedAt",     label: "Filed", conditional: true },
    { key: "status",          label: "Status" },
  ],
  getName: (d) => d.pdfOriginalName ?? "",
  getId:   (d) => d.sessionId ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({
      kind: "pdf",
      value: input.pdfOriginalName ?? input.pdfPath ?? input.sessionId,
    }),
  handler: async (ctx, input) => {
    await oathUploadHandler(ctx, input);
  },
});

export async function runOathUpload(input: OathUploadInput): Promise<void> {
  try {
    await runWorkflow(oathUploadWorkflow, input);
    log.success("oath-upload workflow completed");
  } catch (err) {
    log.error(`oath-upload failed: ${errorMessage(err)}`);
    throw err;
  }
}

export const runOathUploadCli = buildCliAdapter<[OathUploadInput[]], OathUploadInput>({
  workflow: oathUploadWorkflow,
  emptyMessage: "runOathUploadCli: no inputs provided",
  buildInputs: (inputs) => inputs,
  deriveItemId: (input) => input.sessionId,
  buildPendingData: (input) => ({
    ...(input.pdfPath ? { pdfPath: input.pdfPath } : {}),
    pdfOriginalName: input.pdfOriginalName,
    sessionId: input.sessionId,
    ...(input.pdfHash ? { pdfHash: input.pdfHash } : {}),
    ...(input.pdfFileId ? { pdfFileId: input.pdfFileId } : {}),
    ...(input.dryRun ? { dryRun: "true" } : {}),
  }),
});

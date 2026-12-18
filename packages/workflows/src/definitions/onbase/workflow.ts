import { defineWorkflow } from "../../registration.js";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { buildCliAdapter } from "@hr-automation/runtime/cli-adapter";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import { ONBASE_URL } from "./config.js";
import { OnbaseInputSchema, type OnbaseInput } from "./schema.js";
import { onbaseHandler, onbaseSteps } from "./handler.js";

const WORKFLOW = "onbase";

export { onbaseSteps, type OnbaseSteps } from "./handler.js";

export const ONBASE_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy = {
  ...DEFAULT_WORKFLOW_RUNTIME_POLICY,
  memberRow: {
    titleSource: "person",
  },
  prepRow: {
    titleSource: "pdf-original-name",
  },
};

export const onbaseWorkflow = defineWorkflow({
  name: WORKFLOW,
  label: "Import",
  archetype: "operation",
  inputSubject: "eid",
  code: "ob",
  category: "OnBase",
  iconName: "FileStack",
  systems: [
    {
      id: "onbase",
      deferAuth: true,
      resetUrl: ONBASE_URL,
    },
  ],
  authSteps: false,
  steps: onbaseSteps,
  schema: OnbaseInputSchema,
  runtimePolicy: ONBASE_WORKFLOW_RUNTIME_POLICY,
  queueTitle: { kind: "single" },
  batch: {
    mode: "sequential",
    preEmitPending: true,
    betweenItems: ["reset"],
  },
  detailFields: [
    { key: "employeeName", label: "Employee" },
    { key: "ucpathId", label: "UCPath ID" },
    { key: "documentType", label: "Document Type" },
    { key: "sourcePage", label: "Page" },
    { key: "keysetAutofilled", label: "Keyset autofill", conditional: true },
    { key: "status", label: "Status", conditional: true },
  ],
  getName: (d) => d.employeeName || d.ucpathId || "",
  getId: (d) => d.ucpathId ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({
      kind: "person",
      value: input.employeeName || input.ucpathId,
    }),
  handler: async (ctx, input) => {
    await onbaseHandler(ctx, input);
  },
});

export async function runOnbase(input: OnbaseInput): Promise<void> {
  try {
    await runWorkflow(onbaseWorkflow, input);
    log.success("onbase workflow completed");
  } catch (err) {
    log.error(`onbase failed: ${errorMessage(err)}`);
    throw err;
  }
}

export const runOnbaseCli = buildCliAdapter<[OnbaseInput[]], OnbaseInput>({
  workflow: onbaseWorkflow,
  emptyMessage: "runOnbaseCli: no inputs provided",
  buildInputs: (inputs) => inputs,
  deriveItemId: (input) => input.ucpathId,
  buildPendingData: (input) => ({
    ucpathId: input.ucpathId,
    employeeName: input.employeeName ?? "",
    documentType: input.documentType,
    sourcePage: String(input.sourcePage),
    ...(input.pdfOriginalName ? { pdfOriginalName: input.pdfOriginalName } : {}),
    ...(input.dryRun ? { dryRun: "true" } : {}),
  }),
});

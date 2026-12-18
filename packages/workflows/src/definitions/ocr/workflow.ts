import { defineWorkflow } from "../../registration.js";
import type { Ctx } from "@hr-automation/runtime/kernel/types";
import { buildOperatorSubject } from "@hr-automation/domain/operator-subject";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";
import type { WorkflowRuntimePolicy } from "@hr-automation/domain/workflow-runtime/types";
import { runOcrOrchestrator } from "./orchestrator.js";
import { findFrozenTraceId } from "@hr-automation/tracker/find-latest-entry";
import { ocrStatusExtensions } from "@hr-automation/domain/ocr-status";
import { OcrInputSchema, type OcrInput } from "./schema.js";
import {
  subscribeToApproval,
  OcrDiscardedError,
  OcrApprovalCancelledError,
  type ApprovedPayload,
} from "@hr-automation/services/ocr/approval-signal";
import { CancelledError } from "@hr-automation/runtime/kernel/types";

export const OCR_WORKFLOW_RUNTIME_POLICY: WorkflowRuntimePolicy = {
  ...DEFAULT_WORKFLOW_RUNTIME_POLICY,
  preview: {
    rowTypeLabelSuffix: "Preview",
    alwaysAvailable: true,
  },
  prepRow: {
    titleSource: "pdf-original-name",
  },
};

const ocrSteps = [
  "loading-roster",
  "ocr",
  "person-lookup",
  "awaiting-approval",
] as const;

export const ocrWorkflow = defineWorkflow({
  name: "ocr",
  label: "OCR",
  archetype: "preview",
  inputSubject: "pdf",
  statusExtensions: ocrStatusExtensions,
  code: "oc",
  category: "Utils",
  iconName: "FileScan",
  systems: [],
  authSteps: false,
  steps: ocrSteps,
  schema: OcrInputSchema,
  runtimePolicy: OCR_WORKFLOW_RUNTIME_POLICY,
  queueTitle: {
    kind: "operation",
    labelFromInput: (input) => input.formType === "emergency-contact" ? "Emergency Contact" : "Oath",
  },
  detailFields: [{ key: "recordCount", label: "Records" }],
  getName: (d) => d.pdfOriginalName ?? "",
  getId:   (d) => d.sessionId ?? "",
  operatorSubject: (input) =>
    buildOperatorSubject({
      kind: "pdf",
      value: input.pdfOriginalName ?? input.pdfPath ?? input.sessionId,
    }),
  handler: ocrKernelHandler,
});

async function ocrKernelHandler(ctx: Ctx<typeof ocrSteps, OcrInput>, input: OcrInput): Promise<void> {
  let lastReviewData: Record<string, unknown> | undefined;
  let result: Awaited<ReturnType<typeof runOcrOrchestrator>>;
  try {
    const orchestratorInput = {
      ...input,
      ...(input.parentRunId ?? ctx.parentRunId
        ? { parentRunId: input.parentRunId ?? ctx.parentRunId }
        : {}),
    };
    result = await runOcrOrchestrator(orchestratorInput, {
      runId: ctx.runId,
      trackerDir: ctx.trackerDir,
      signal: ctx.signal,
      onPhase: (step) => ctx.reportPhase(step),
      onReviewData: (data) => { lastReviewData = data; },
    });
  } catch (err) {
    const { parentRunId: _parentRunId, ...reviewData } = lastReviewData ?? {};
    ctx.updateData({ ...reviewData, mode: "prepare" });
    throw err;
  }
  if (result.status === "complete") {
    const { parentRunId: _completeParentRunId, ...reviewData } = lastReviewData ?? {};
    const frozenTraceId = findFrozenTraceId({
      workflow: "ocr",
      runId: ctx.runId,
      ...(ctx.trackerDir ? { trackerDir: ctx.trackerDir } : {}),
    });
    ctx.updateData({
      ...reviewData,
      ...(frozenTraceId ? { __traceId: frozenTraceId } : {}),
      mode: "prepare",
    });
    return;
  }
  if (result.status !== "awaiting-approval") {
    return;
  }
  let payload: ApprovedPayload;
  try {
    payload = await subscribeToApproval(
      { workflow: "ocr", sessionId: input.sessionId, runId: ctx.runId },
      { signal: ctx.signal, trackerDir: ctx.trackerDir },
    );
  } catch (err) {
    if (err instanceof OcrDiscardedError) {
      throw err;
    }
    if (err instanceof OcrApprovalCancelledError) {
      throw new CancelledError("awaiting-approval");
    }
    throw err;
  }
  const update: Record<string, unknown> = {
    records: JSON.stringify(payload.records),
    recordCount: String(payload.records.length),
  };
  if (payload.fannedOutItemIds) {
    update.fannedOutItemIds = JSON.stringify(payload.fannedOutItemIds);
    update.fannedOutCount = String(payload.fannedOutItemIds.length);
  }
  ctx.updateData(update);
}

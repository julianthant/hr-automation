import type { TrackerEntry } from "@/components/shared/types";
import {
  buildWorkflowActionRequest,
  type BuildWorkflowActionRequestArgs,
  type WorkflowActionHttpRequest,
} from "@/components/hooks/useWorkflowActionDispatcher";
import type { WorkflowActionDescriptor } from "@hr-automation/domain/workflow-runtime/types";
import { readOcrPrepCancelContext } from "@hr-automation/domain/ocr-prep-cancel";
import { findEnabledAction } from "@/lib/workflow-action-utils";

export interface RowCancelRequestArgs {
  workflow: string;
  id: string;
  runId?: string;
  date?: string;
  entry?: TrackerEntry;
  actions?: WorkflowActionDescriptor[];
  status?: string;
}

function ocrPrepContext(entry: TrackerEntry | undefined) {
  return readOcrPrepCancelContext(entry?.data ?? undefined);
}

export function isOcrPrepProxyEntry(entry: TrackerEntry | undefined): boolean {
  return ocrPrepContext(entry) !== null;
}

export function resolveRowCancelStatus(args: RowCancelRequestArgs): string | undefined {
  const cancelAction = findEnabledAction(args.actions, "cancel");
  return args.status ?? cancelAction?.targets[0]?.status ?? args.entry?.status;
}

export function buildRowCancelDispatchArgs(args: RowCancelRequestArgs): BuildWorkflowActionRequestArgs {
  const { workflow, id, runId, date, entry, actions } = args;
  const cancelAction = findEnabledAction(actions, "cancel");
  const ocrPrep = ocrPrepContext(entry);

  if (ocrPrep) {
    const ocrTarget = { workflowId: "ocr", id: ocrPrep.ocrSessionId, runId: ocrPrep.ocrRunId };
    const isParentRow = workflow !== "ocr";
    return {
      transport: "cancel-queued",
      kind: "cancel",
      action: cancelAction ? { ...cancelAction, targets: [ocrTarget] } : cancelAction,
      fallbackTarget: ocrTarget,
      ocrSessionId: ocrPrep.ocrSessionId,
      reason: `Cancelled from ${workflow} queue`,
      ...(isParentRow
        ? { parentWorkflow: workflow, parentRunId: runId, parentItemId: id }
        : {}),
      formType: ocrPrep.formType,
    };
  }

  const isRunning = resolveRowCancelStatus(args) === "running";
  return {
    transport: "cancel-queued",
    kind: "cancel",
    action: cancelAction,
    fallbackTarget: { workflowId: workflow, id, runId, date },
    ...(isRunning ? { status: "running" as const } : {}),
  };
}

export function buildRowCancelRequest(args: RowCancelRequestArgs): WorkflowActionHttpRequest {
  return buildWorkflowActionRequest(buildRowCancelDispatchArgs(args));
}

export interface OperationTreeCancelArgs {
  workflow: string;
  id: string;
  runId?: string;
}

export function buildOperationTreeCancelRequest(
  args: OperationTreeCancelArgs,
): WorkflowActionHttpRequest {
  const { workflow, id, runId } = args;
  return {
    path: "/api/cancel-queued",
    body: {
      workflow,
      id,
      ...(runId !== undefined ? { runId } : {}),
      scope: "tree",
      treeExcludeRoots: true,
    },
  };
}

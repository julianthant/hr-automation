import { appendLogEntry } from "@hr-automation/tracker/jsonl";
import { getFormSpec } from "@hr-automation/workflows/forms/registry";
import {
  requestOcrPrepareAbort,
} from "@hr-automation/services/ocr/prepare-abort";
import { deleteDelegatedChildrenForRun } from "@hr-automation/runtime/control/delete";
import {
  emitInheritedRow,
  findInheritedPriorEntry,
  PriorTrackerRowNotFoundError,
} from "@hr-automation/tracker/emit-inherited";
import { openControlStores } from "@hr-automation/runtime/control/shared";
import { isTerminalTaskState } from "@hr-automation/runtime/task-store/types";
import { openTaskStore, cancelQueuedChildTasksForParentRun } from "@hr-automation/tracker/tasks/store";
import { readFormType, readParentRunId, readOperationWorkflow } from "../../ocr/shared.js";
import { emitDiscarded } from "@hr-automation/services/ocr/approval-signal";
import { discardOcrApproval } from "@hr-automation/tracker/state/ocr-approval-store";

const WORKFLOW = "ocr";

export interface DiscardInput {
  sessionId: string;
  runId: string;
  reason?: string;
  parentWorkflow?: string;
  parentRunId?: string;
  parentItemId?: string;
  formType?: string;
}
export interface DiscardResponse {
  kind: "completed" | "invalid" | "conflict";
  value: { ok: boolean; error?: string };
}
export interface DiscardHandlerOpts {
  trackerDir?: string;
}
export function buildOcrDiscardHandler(opts: DiscardHandlerOpts = {}) {
  return async (input: DiscardInput): Promise<DiscardResponse> => {
    if (!input.sessionId || !input.runId) {
      return { kind: "invalid", value: { ok: false, error: "Missing sessionId/runId" } };
    }
    const trackerDir = opts.trackerDir;
    const stores = openControlStores(trackerDir ?? ".tracker");
    const ocrPriorEntry = findInheritedPriorEntry({
      workflow: WORKFLOW,
      trackerDir,
      id: input.sessionId,
      runId: input.runId,
      db: stores.taskStore.db,
    });
    if (!ocrPriorEntry) {
      return {
        kind: "invalid",
        value: {
          ok: false,
          error: `cannot discard OCR prep: prior tracker row is missing for sessionId=${input.sessionId} runId=${input.runId}`,
        },
      };
    }
    const parentRunId = input.parentRunId || readParentRunId(input.sessionId, opts.trackerDir);
    const formType = input.formType || readFormType(input.sessionId, opts.trackerDir);
    const spec = formType ? getFormSpec(formType) : null;
    const operationWorkflow = readOperationWorkflow(input.sessionId, opts.trackerDir);
    const parentWorkflow =
      operationWorkflow === "oath-upload"
        ? undefined
        : input.parentWorkflow || operationWorkflow || spec?.approveTo?.workflow;
    const parentItemId = input.parentItemId || `ocr-prep-${input.sessionId}`;
    if (parentRunId && parentWorkflow) {
      const parentPriorEntry = findInheritedPriorEntry({
        workflow: parentWorkflow,
        trackerDir,
        id: parentItemId,
        runId: parentRunId,
        db: stores.taskStore.db,
      });
      if (!parentPriorEntry) {
        return {
          kind: "invalid",
          value: {
            ok: false,
            error: `cannot discard parent row: prior tracker row is missing for workflow=${parentWorkflow} id=${parentItemId} runId=${parentRunId}`,
          },
        };
      }
    }
    const discardResult = discardOcrApproval(stores.taskStore.control, {
      sessionId: input.sessionId,
      runId: input.runId,
      error: input.reason ? input.reason : "operator discarded OCR prep",
    });
    if (discardResult === "already-approved") {
      return {
        kind: "conflict",
        value: { ok: false, error: "OCR approval is already complete and cannot be discarded" },
      };
    }
    if (discardResult === "already-failed") {
      return {
        kind: "conflict",
        value: { ok: false, error: "OCR approval is already terminal and cannot be discarded again" },
      };
    }
    requestOcrPrepareAbort(input.sessionId, input.runId);
    emitDiscarded(
      { workflow: WORKFLOW, sessionId: input.sessionId, runId: input.runId },
      input.reason ?? "operator discarded OCR prep",
    );
    cancelQueuedChildTasksForParentRun(openTaskStore(opts.trackerDir), {
      parentRunId: input.runId,
      reason: input.reason ?? "OCR prep discarded",
    });
    const anchorTask = stores.taskStore.findTaskByIdentity({
      workflow: WORKFLOW,
      itemId: input.sessionId,
      runId: input.runId,
    });
    if (anchorTask && !isTerminalTaskState(anchorTask.state)) {
      stores.taskStore.markTaskCancelled({
        taskId: anchorTask.taskId,
        reason: input.reason ?? "OCR prep discarded",
      });
    }
    deleteDelegatedChildrenForRun(opts.trackerDir ?? ".tracker", input.runId);
    try {
      emitInheritedRow({
        workflow: WORKFLOW,
        trackerDir,
        id: input.sessionId,
        runId: input.runId,
        status: "failed",
        step: "discarded",
        db: stores.taskStore.db,
        ...(input.reason ? { error: input.reason } : {}),
      });
    } catch (err) {
      if (err instanceof PriorTrackerRowNotFoundError) {
        return {
          kind: "invalid",
          value: {
            ok: false,
            error: `cannot discard OCR prep: prior tracker row is missing for sessionId=${input.sessionId} runId=${input.runId}`,
          },
        };
      }
      throw err;
    }
    if (parentRunId) {
      if (parentWorkflow) {
        const ts = new Date().toISOString();
        try {
          emitInheritedRow({
            workflow: parentWorkflow,
            trackerDir,
            id: parentItemId,
            runId: parentRunId,
            status: "failed",
            step: "discarded",
            db: stores.taskStore.db,
            data: { ocrStatus: "discarded", ocrStep: "discarded" },
            ...(input.reason ? { error: input.reason } : {}),
          });
        } catch (err) {
          if (err instanceof PriorTrackerRowNotFoundError) {
            return {
              kind: "invalid",
              value: {
                ok: false,
                error: `cannot discard parent row: prior tracker row is missing for workflow=${parentWorkflow} id=${parentItemId} runId=${parentRunId}`,
              },
            };
          }
          throw err;
        }
        appendLogEntry(
          {
            workflow: parentWorkflow,
            itemId: parentItemId,
            runId: parentRunId,
            level: "error",
            message: `Operator discarded OCR preparation · ${input.reason ?? "operator discarded the OCR prep row"}`,
            event: "operation:discarded",
            category: "operator",
            occasion: "cancelled",
            ts,
          },
          opts.trackerDir,
        );
      }
    }
    return { kind: "completed", value: { ok: true } };
  };
}

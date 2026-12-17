import { getDependencySummaryByParentRunId, openTaskStore } from "@hr-automation/tracker/tasks/store";

export interface TaskDependenciesInput {
  parentRunId?: string;
}

export interface TaskDependenciesOk {
  ok: true;
  parentRunId: string;
  summary: {
    total: number;
    pending: number;
    satisfied: number;
    failed: number;
    cancelled: number;
  };
  children: Array<{
    workflow: string;
    itemId: string;
    runId?: string;
    status: string;
    metadata: Record<string, unknown>;
    traceId?: string;
  }>;
}

export type TaskDependenciesResult =
  | { kind: "completed"; value: TaskDependenciesOk }
  | { kind: "invalid" | "failed"; value: { ok: false; error: string } };

export function buildTaskDependenciesHandler(opts: {
  trackerDir?: string;
  getSummaryByParentRunId?: (parentRunId: string) => Promise<Omit<TaskDependenciesOk, "ok">>;
} = {}) {
  return async (input: TaskDependenciesInput): Promise<TaskDependenciesResult> => {
    const parentRunId = (input.parentRunId ?? "").trim();
    if (!parentRunId) {
      return { kind: "invalid", value: { ok: false, error: "parentRunId is required" } };
    }

    try {
      const summary = opts.getSummaryByParentRunId
        ? await opts.getSummaryByParentRunId(parentRunId)
        : getDependencySummaryByParentRunId(openTaskStore(opts.trackerDir), parentRunId);
      return { kind: "completed", value: { ok: true, ...summary } };
    } catch (err) {
      return {
        kind: "failed",
        value: { ok: false, error: err instanceof Error ? err.message : String(err) },
      };
    }
  };
}

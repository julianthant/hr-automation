import { useMemo } from "react";
import { createPolledResource, type PolledResource } from "./resource-factory.js";

export interface TaskDependencySummary {
  total: number;
  pending: number;
  satisfied: number;
  failed: number;
  cancelled: number;
}

export interface TaskDependencyChild {
  workflow: string;
  itemId: string;
  runId?: string;
  status: string;
  metadata: Record<string, unknown>;
  traceId?: string;
}

export interface TaskDependenciesState {
  summary: TaskDependencySummary | null;
  children: TaskDependencyChild[];
  unknown: boolean;
}

export const INITIAL_TASK_DEPENDENCIES_STATE: TaskDependenciesState = {
  summary: null,
  children: [],
  unknown: false,
};

export type TaskDependencyPollResult =
  | { kind: "success"; summary: TaskDependencySummary | null; children: TaskDependencyChild[] }
  | { kind: "error" };

export function applyTaskDependencyPoll(
  prev: TaskDependenciesState,
  result: TaskDependencyPollResult,
): TaskDependenciesState {
  if (result.kind === "error") {
    return prev.unknown ? prev : { ...prev, unknown: true };
  }
  return { summary: result.summary, children: result.children, unknown: false };
}

async function readDependencies(parent: string, signal: AbortSignal): Promise<TaskDependencyPollResult> {
  try {
    const response = await fetch(`/api/task-dependencies?parentRunId=${encodeURIComponent(parent)}`, { signal });
    if (!response.ok) return { kind: "error" };
    const body = await response.json() as {
      ok: boolean;
      summary?: TaskDependencySummary;
      children?: TaskDependencyChild[];
    };
    if (!body.ok) return { kind: "error" };
    return { kind: "success", summary: body.summary ?? null, children: body.children ?? [] };
  } catch {
    return { kind: "error" };
  }
}

export function createDependencies(parent?: string) {
  const resource: PolledResource<TaskDependenciesState> = createPolledResource({
    initial: parent ? { ...INITIAL_TASK_DEPENDENCIES_STATE, unknown: true } : INITIAL_TASK_DEPENDENCIES_STATE,
    intervalMs: 1_000,
    resetWhenIdle: true,
    async fetcher(signal) {
      if (!parent) return INITIAL_TASK_DEPENDENCIES_STATE;
      const result = await readDependencies(parent, signal);
      return applyTaskDependencyPoll(resource.peek(), result);
    },
  });
  return resource;
}

export function useTaskDependencies(parentRunId: string | undefined): TaskDependenciesState {
  const resource = useMemo(() => createDependencies(parentRunId), [parentRunId]);
  return resource.useResource(!!parentRunId);
}

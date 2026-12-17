import { transaction } from "@hr-automation/platform/sqlite";
import { completesWithDependencies } from "@hr-automation/domain/task-control";
import { makeDependencyProjectionReader, type DependencyProjectionReader, type ProjectedRun } from "@hr-automation/tracker/tasks/projection";

import { emitTrackerRow, type TrackerEntry, type TrackerRowEmission } from "@hr-automation/tracker/jsonl";
import type { TaskStore } from "@hr-automation/tracker/tasks/store";
import {
  allDependenciesTerminal,
  listPendingDependencies,
  markDependencyTerminal,
  updateAttemptStatus,
  updateTaskStatus,
} from "@hr-automation/tracker/tasks/store";
import type { PendingTaskDependency } from "@hr-automation/tracker/tasks/store";

type Continuation = (args: {
  store: TaskStore;
  dependency: PendingTaskDependency;
  parentRun: ProjectedRun;
  childRun: ProjectedRun;
  now: string;
  emitTracker: (entry: TrackerEntry) => void;
}) => Promise<{ ok: true } | { ok: false; reason: string }>;

export type Continuations = Record<PendingTaskDependency["kind"], Continuation>;

export interface DependencySchedulerTickOpts {
  store: TaskStore;
  projection?: DependencyProjectionReader;
  now?: string;
  trackerDir?: string;
  emitTracker?: (entry: TrackerEntry) => void;
  limit?: number;
}

export interface DependencySchedulerTickResult {
  dependenciesScanned: number;
  dependenciesResolved: number;
  continuationsApplied: number;
  errors: string[];
}

export interface DependencySchedulerHandle {
  stop(): void;
}

export function startDependencyScheduler(continuations: Continuations, opts: {
  trackerDir?: string;
  intervalMs?: number;
  onError?: (err: unknown) => void;
  canRun?: () => boolean;
} = {}): DependencySchedulerHandle {
  const intervalMs = opts.intervalMs ?? 1000;
  let stopped = false;
  let running = false;
  const tick = async (): Promise<void> => {
    if (stopped || running || opts.canRun?.() === false) return;
    running = true;
    try {
      const result = await runDependencySchedulerTickForTrackerDir(continuations, opts.trackerDir);
      if (result.errors.length > 0) {
        throw new Error(result.errors.join("; "));
      }
    } catch (err) {
      opts.onError?.(err);
    } finally {
      running = false;
    }
  };
  const interval = setInterval(() => {
    void tick();
  }, intervalMs);
  void tick();
  return {
    stop() {
      stopped = true;
      clearInterval(interval);
    },
  };
}

export async function runDependencySchedulerTick(
  continuations: Continuations,
  opts: DependencySchedulerTickOpts,
): Promise<DependencySchedulerTickResult> {
  const now = opts.now ?? new Date().toISOString();
  const projection = opts.projection ?? makeDependencyProjectionReader(opts.store);
  const emitTracker = opts.emitTracker ?? ((entry: TrackerEntry) => emitTrackerRow(entry as TrackerRowEmission, opts.trackerDir));
  const pending = listPendingDependencies(opts.store, { limit: opts.limit ?? 100 });
  const result: DependencySchedulerTickResult = {
    dependenciesScanned: pending.length,
    dependenciesResolved: 0,
    continuationsApplied: 0,
    errors: [],
  };
  for (const dep of pending) {
    try {
      const childRun = await projection.getLatestRun({
        workflow: dep.child.workflow,
        itemId: dep.child.itemId,
        runId: dep.child.runId,
      });
      if (!childRun || !isTerminal(childRun.status)) continue;
      let continuationApplied = false;
      if (Object.hasOwn(continuations, dep.kind)) {
        const parentRun = await projection.getLatestParentRun({
          workflow: dep.parent.workflow,
          itemId: dep.parent.itemId,
          runId: dep.parent.runId,
        });
        if (!parentRun) {
          result.errors.push(
            `Continuation skipped for dependency ${dep.id}: parent run ${dep.parent.runId ?? dep.parent.itemId} not found in projection`,
          );
          continue;
        }
        const continuation = await continuations[dep.kind]({
          store: opts.store, dependency: dep, parentRun, childRun, now, emitTracker,
        });
        if (!continuation.ok) {
          result.errors.push(`Continuation skipped for dependency ${dep.id}: ${continuation.reason}`);
          continue;
        }
        continuationApplied = true;
      }
      settleDependency(opts.store, dep, childRun, now);
      result.dependenciesResolved += 1;
      if (continuationApplied) result.continuationsApplied += 1;
    } catch (err) {
      result.errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  return result;
}

function settleDependency(store: TaskStore, dep: PendingTaskDependency, childRun: ProjectedRun, now: string) {
  const terminalStatus = childRun.status === "done" || childRun.status === "skipped" ? "satisfied" : "failed";
  const childTaskStatus = childRun.status === "failed" ? "failed" : "done";
  transaction(store.db, () => {
    markDependencyTerminal(store, {
      dependencyId: dep.id,
      status: terminalStatus,
      result: {
        workflow: childRun.workflow,
        itemId: childRun.id,
        runId: childRun.runId,
        status: childRun.status,
        data: childRun.data ?? {},
        error: childRun.error,
      },
      now,
    });
    updateTaskStatus(store, {
      taskId: dep.child.id,
      status: childTaskStatus,
      now,
    });
    updateAttemptStatus(store, {
      taskId: dep.child.id,
      runId: dep.child.runId,
      status: childTaskStatus,
      now,
    });
    if (completesWithDependencies(dep.parent.taskKind) && allDependenciesTerminal(store, dep.parent.id)) {
      updateTaskStatus(store, {
        taskId: dep.parent.id,
        status: "done",
        now,
      });
    }
  });
}

export async function runDependencySchedulerTickForTrackerDir(
  continuations: Continuations,
  trackerDir?: string,
): Promise<DependencySchedulerTickResult> {
  const { openTaskStore } = await import("@hr-automation/tracker/tasks/store");
  return runDependencySchedulerTick(continuations, { store: openTaskStore(trackerDir), trackerDir });
}

function isTerminal(status: TrackerEntry["status"]): boolean {
  return status === "done" || status === "failed" || status === "skipped";
}

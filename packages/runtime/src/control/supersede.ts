import { buildCancelQueuedHandler, buildCancelRunningHandler } from "./cancel.js";
import { openControlStores } from "./shared.js";
import { log } from "@hr-automation/tracker/log";

const RUNNING_STATES = new Set(["claimed", "running", "cancel_requested", "cancelling"]);

export interface SupersedePriorRunsRequest {
  workflow: string;
  itemIds: string[];
  exceptRunIds?: string[];
}

export interface SupersedePriorRunsResult {
  cancelled: number;
}

export function buildSupersedePriorRunsHandler(dir: string) {
  const cancelQueued = buildCancelQueuedHandler(dir);
  const cancelRunning = buildCancelRunningHandler(dir);
  return async (req: SupersedePriorRunsRequest): Promise<SupersedePriorRunsResult> => {
    if (!req.workflow || req.itemIds.length === 0) return { cancelled: 0 };
    const except = new Set(req.exceptRunIds ?? []);
    const stores = openControlStores(dir);
    let cancelled = 0;
    for (const itemId of new Set(req.itemIds)) {
      let active: ReturnType<typeof stores.taskStore.listActiveRootTasksForItem>;
      try {
        active = stores.taskStore.listActiveRootTasksForItem({ workflow: req.workflow, itemId });
      } catch (err) {
        log.warn(
          `[supersede] could not list prior runs for ${req.workflow}/${itemId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        continue;
      }
      for (const task of active) {
        if (task.runId && except.has(task.runId)) continue;
        try {
          const result =
            task.runId && RUNNING_STATES.has(task.controlState)
              ? await cancelRunning({ workflow: req.workflow, id: itemId, runId: task.runId })
              : await cancelQueued({
                  workflow: req.workflow,
                  id: itemId,
                  ...(task.runId ? { runId: task.runId } : {}),
                });
          if (result.ok) {
            cancelled++;
            log.step(
              `[supersede] cancelled prior ${req.workflow}/${itemId} run=${task.runId ?? "?"} (was ${task.controlState}) — superseded by a newer run`,
            );
          } else {
            log.step(
              `[supersede] skipped prior ${req.workflow}/${itemId} run=${task.runId ?? "?"} (${task.controlState}): ${result.error}`,
            );
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          log.warn(
            `[supersede] cancel threw for ${req.workflow}/${itemId} run=${task.runId ?? "?"}: ${message}`,
          );
          throw new Error(
            `[supersede] failed to cancel prior ${req.workflow}/${itemId} run=${
              task.runId ?? "?"
            } — refusing to enqueue a new run while the old one may still be active: ${message}`,
            { cause: err },
          );
        }
      }
    }
    return { cancelled };
  };
}

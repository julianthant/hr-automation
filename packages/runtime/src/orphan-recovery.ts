import {
  listWorkflows,
  emitTrackerRow,
  DEFAULT_DIR,
} from "@hr-automation/tracker/jsonl";
import type { StampedData } from "@hr-automation/tracker/jsonl";
import { deriveRowArchetype, resolveArchetype } from "@hr-automation/domain/row-archetype";
import { log } from "@hr-automation/tracker/log";
import { filterDaemonsNotShuttingDown, findAliveDaemons } from "./daemon/registry.js";
import { wakeDaemonsForReleasedParents } from "./daemon/client.js";
import { readQueueState, failQueuedOrphan } from "./daemon/queue.js";
import { buildTrackerDataForInput } from "./daemon/enqueue-dispatch.js";
import { openControlDb } from "./control-db.js";
import { createTaskStore } from "./task-store/index.js";

import type { WorkflowLoader } from "./daemon/enqueue-dispatch.js";
import type { QueueItem } from "@hr-automation/contracts/daemon";

const ORPHAN_QUEUE_GRACE_MS = 5 * 60 * 1000;

export async function scanOrphanedQueueItems(loadWorkflow: WorkflowLoader, dir = DEFAULT_DIR): Promise<void> {
  try {
    const workflows = listWorkflows(dir);
    const nowMs = Date.now();
    for (const wf of workflows) {
      const state = await readQueueState(wf, dir);
      if (state.queued.length === 0) continue;
      const stale = state.queued.filter((item) => {
        const enqMs = Date.parse(item.enqueuedAt);
        if (!Number.isFinite(enqMs)) return true;
        return nowMs - enqMs >= ORPHAN_QUEUE_GRACE_MS;
      });
      if (stale.length === 0) continue;
      const aliveRaw = await findAliveDaemons(wf, dir);
      const alive = await filterDaemonsNotShuttingDown(aliveRaw);
      if (alive.length > 0) continue;
      await failStaleItems(wf, stale, dir, loadWorkflow);
    }
  } catch (err) {
    log.warn(`scanOrphanedQueueItems skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function failStaleItems(wf: string, stale: QueueItem[], dir: string, loadWorkflow: WorkflowLoader) {
  log.warn(`[orphan-sweep] ${wf}: ${stale.length} queued item(s) past grace with 0 claimable daemons; marking failed`);
  const nowIso = new Date().toISOString();
  const failError = "No alive daemon available to process this item. Start a daemon and retry.";
  const loadedWf = await loadWorkflow(wf).catch(() => {
    log.warn("[orphan-sweep] Workflow metadata unavailable");
    return null;
  });
  const controlDb = openControlDb({ trackerDir: dir });
  try {
    const taskStore = createTaskStore(controlDb);
    for (const item of stale) {
      const runId = item.runId;
      if (!runId) {
        log.warn(`[orphan-sweep] ${wf}: item ${item.id} has no runId — skipping`);
        continue;
      }
      try {
        if (!failQueuedOrphan(taskStore, wf, item, failError, dir)) continue;
        if (item.taskId) {
          const released = taskStore.markDependencyFromChildTerminal({
            childTaskId: item.taskId,
            childState: "failed",
          });
          void wakeDaemonsForReleasedParents(released, dir);
        }
      } catch (err) {
        log.warn("[orphan-sweep] Transition failed: " + String(err));
        continue;
      }
      try {
        const concreteArchetype = loadedWf
          ? resolveArchetype(loadedWf.config, item.input)
          : "single";
        const data: StampedData = {
          ...buildTrackerDataForInput(item.input),
          archetype: deriveRowArchetype(concreteArchetype, item.parentRunId),
        };
        emitTrackerRow(
          {
            workflow: wf,
            timestamp: nowIso,
            id: item.id,
            runId,
            ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
            status: "failed",
            data,
            error: failError,
          },
          dir
        );
      } catch (err) {
        log.warn("[orphan-sweep] Tracker emission failed: " + String(err));
      }
    }
  } finally {
    controlDb.close();
  }
}

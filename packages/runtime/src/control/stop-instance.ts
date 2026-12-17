import { randomUUID } from "node:crypto";

import {
  findAliveDaemons,
  filterPeersAvailableForHandoff,
  invalidateAliveDaemonsCache,
} from "../daemon/registry.js";
import {
  markItemFailed,
  markItemFailedIfActive,
  readQueueState,
} from "../daemon/queue.js";
import { stopDaemon } from "../daemon/client.js";
import type { Daemon } from "@hr-automation/contracts/daemon";
import {
  readSessionEvents,
  emitWorkflowEnd,
  workflowNameFromInstance,
  type SessionEvent,
} from "@hr-automation/tracker/session-events";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { openControlStores } from "./shared.js";
import { emitInheritedRow, PriorTrackerRowNotFoundError } from "@hr-automation/tracker/emit-inherited";

export interface StopDaemonInstanceRequest {
  workflow: string;
  instance: string;
  force?: boolean;
}

export interface StopDaemonInstanceResult {
  ok: boolean;
  workflow: string;
  instance: string;
  daemonStopped: boolean;
  browsersKilled: number;
  reassignable: boolean;
  error?: string;
}

async function failDirectKilledInstanceClaim(
  dir: string,
  workflow: string,
  pid: number,
): Promise<string | null> {
  let stores: ReturnType<typeof openControlStores> | undefined;
  try {
    stores = openControlStores(dir);
    const { taskStore, workerStore } = stores;
    const worker = workerStore
      .listWorkers(workflow)
      .find((w) => w.pid === pid && w.currentTaskId);
    const taskId = worker?.currentTaskId;
    if (!taskId) return null;
    const task = taskStore.getTask(taskId);
    if (!task || !task.currentRunId) return null;
    if (task.state === "done" || task.state === "failed" || task.state === "cancelled") {
      return null;
    }
    const runId = task.currentRunId;
    const failReason =
      "Daemon was stopped (direct kill — lockfile already gone); its in-flight item was failed.";
    await markItemFailed(workflow, task.itemId, failReason, runId, dir);
    if (task.currentAttemptId) {
      taskStore.markTaskFailed({
        taskId: task.taskId,
        attemptId: task.currentAttemptId,
        error: failReason,
      });
    }
    try {
      emitInheritedRow({
        workflow,
        trackerDir: dir,
        id: task.itemId,
        runId,
        status: "failed",
        error: failReason,
        ...(task.parentRunId ? { parentRunId: task.parentRunId } : {}),
        db: taskStore.db,
      });
    } catch (err) {
      if (!(err instanceof PriorTrackerRowNotFoundError)) throw err;
    }
    return task.itemId;
  } catch (err) {
    log.warn(
      `[stop-instance] failed to fail in-flight claim after direct kill of pid=${pid} for '${workflow}': ${errorMessage(err)}`,
    );
    return null;
  } finally {
    try {
      stores?.taskStore.close();
    } catch { log.debug("Control store close failed") }
  }
}

async function failDirectKilledInstanceQueue(
  dir: string,
  workflow: string,
): Promise<number> {
  const failReason =
    "No daemon available to run this item — the instance was stopped (direct kill, no peer to absorb the queue).";
  let failed = 0;
  try {
    const queueState = await readQueueState(workflow, dir);
    for (const item of queueState.queued) {
      const runId = item.runId ?? randomUUID();
      let won: boolean;
      try {
        won = await markItemFailedIfActive(workflow, item.id, failReason, runId, dir);
      } catch (err) {
        log.warn(
          `[stop-instance] mark-terminal threw for queued item '${item.id}' in '${workflow}' — not treating as won: ${errorMessage(err)}`,
        );
        won = false;
      }
      if (!won) continue;
      try {
        emitInheritedRow({
          workflow,
          trackerDir: dir,
          id: item.id,
          runId,
          status: "failed",
          error: failReason,
          ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
        });
      } catch { log.debug("Failed to emit stop row") }
      failed += 1;
    }
  } catch (err) {
    log.warn(
      `[stop-instance] failed to sweep queued items after direct kill for '${workflow}': ${errorMessage(err)}`,
    );
  }
  return failed;
}

const DAEMON_OWN_END_GRACE_MS = 1_000;
const DAEMON_OWN_END_POLL_MS = 50;

export async function shouldSynthesizeStopInstanceEnd(opts: {
  alreadyEnded: boolean;
  daemonWillEmitOwnEnd: boolean;
  hasInstanceEnded: () => boolean;
  graceMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<boolean> {
  const {
    alreadyEnded,
    daemonWillEmitOwnEnd,
    hasInstanceEnded,
    graceMs = DAEMON_OWN_END_GRACE_MS,
    pollMs = DAEMON_OWN_END_POLL_MS,
    sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  } = opts;
  if (alreadyEnded) return false;
  if (!daemonWillEmitOwnEnd) return true;
  if (hasInstanceEnded()) return false;
  let waited = 0;
  while (waited < graceMs) {
    await sleep(pollMs);
    waited += pollMs;
    if (hasInstanceEnded()) return false;
  }
  return true;
}

export function buildStopDaemonInstanceHandler(dir: string) {
  return async (req: StopDaemonInstanceRequest): Promise<StopDaemonInstanceResult> => {
    const workflow = req.workflow?.trim();
    const instance = req.instance?.trim();
    const force = req.force ?? true;
    const fail = (error: string): StopDaemonInstanceResult => ({
      ok: false,
      workflow: workflow ?? "",
      instance: instance ?? "",
      daemonStopped: false,
      browsersKilled: 0,
      reassignable: false,
      error,
    });
    if (!workflow) return fail("workflow is required");
    if (!instance) return fail("instance is required");
    const { pid, browserPids, alreadyEnded } = readInstanceProcesses(dir, instance, workflow);
    const alive = await findAliveDaemons(workflow, dir);
    const target = pid ? alive.find((d) => d.pid === pid) : undefined;
    const reassignable = pid != null && alive.some((d) => d.pid !== pid);
    let daemonStopped = false;
    if (target) {
      await stopDaemon(target, force, true);
      daemonStopped = true;
    } else if (pid && pid !== process.pid) {
      try {
        process.kill(pid, force ? "SIGKILL" : "SIGTERM");
        daemonStopped = true;
      } catch { log.debug("Daemon termination unavailable") }
      const failedItemId = await failDirectKilledInstanceClaim(dir, workflow, pid);
      if (failedItemId) {
        log.step(
          `[stop-instance] direct kill of '${instance}' (pid=${pid}) — failed orphaned in-flight item '${failedItemId}'`,
        );
      }
      const survivors = alive.filter((d) => d.pid !== pid);
      const handoffPeers =
        survivors.length > 0 ? await filterPeersAvailableForHandoff(survivors) : [];
      if (handoffPeers.length === 0) {
        const failedQueued = await failDirectKilledInstanceQueue(dir, workflow);
        if (failedQueued > 0) {
          log.step(
            `[stop-instance] direct kill of '${instance}' — also failed ${failedQueued} never-claimed queued item(s) (no peer to absorb them)`,
          );
        }
      }
    }
    const browsersKilled = force ? killBrowsers(browserPids, instance) : 0;
    await finishInstance(target, dir, instance, workflow, alreadyEnded);
    invalidateAliveDaemonsCache(workflow, dir);
    return { ok: true, workflow, instance, daemonStopped, browsersKilled, reassignable };
  };
}

async function finishInstance(target: Daemon | undefined, dir: string, instance: string, workflow: string, alreadyEnded: boolean) {
  const daemonWillEmitOwnEnd = Boolean(target);
  const hasInstanceEnded = (): boolean => readSessionEvents(dir).some(
    (event) => event.type === "workflow_end" &&
      event.workflowInstance === instance &&
      workflowNameFromInstance(event.workflowInstance) === workflow
  );
  if (await shouldSynthesizeStopInstanceEnd({ alreadyEnded, daemonWillEmitOwnEnd, hasInstanceEnded })) {
    try {
      emitWorkflowEnd(instance, "failed", dir);
    } catch (err) {
      log.warn(
        `[stop-instance] failed to synthesize workflow_end for '${instance}': ${errorMessage(err)}`
      );
    }
  }
}

function readInstanceProcesses(dir: string, instance: string, workflow: string) {
  const events = readSessionEvents(dir);
  let startEvent: SessionEvent | undefined;
  let alreadyEnded = false;
  const browserPids = new Set<number>();
  for (const event of events) {
    if (event.workflowInstance !== instance) continue;
    if (workflowNameFromInstance(event.workflowInstance) !== workflow) continue;
    if (event.type === "workflow_start") startEvent = event;
    if (event.type === "workflow_end") alreadyEnded = true;
    if (event.type === "browser_launch" && typeof event.chromiumPid === "number") {
      browserPids.add(event.chromiumPid);
    }
  }
  const pid = startEvent?.pid;
  return { pid, browserPids, alreadyEnded };
}

function killBrowsers(browserPids: Set<number>, instance: string) {
  let browsersKilled = 0;
  for (const bpid of browserPids) {
    try {
      process.kill(bpid, 0);
    } catch {
      continue;
    }
    try {
      process.kill(bpid, "SIGKILL");
      browsersKilled += 1;
    } catch (err) {
      log.warn(
        `[stop-instance] failed to SIGKILL chromium pid=${bpid} for '${instance}': ${errorMessage(err)}`,
      );
    }
  }
  return browsersKilled;
}

import { setTimeout as sleep } from "node:timers/promises";

import { stopDaemons } from "../../core/daemon/client.js";
import { readQueueState } from "../../core/daemon/queue.js";
import { findAliveDaemons } from "../../core/daemon/registry.js";
import { errorMessage } from "../../utils/errors.js";
import { log } from "@hr-automation/tracker/log";
import { buildCancelQueuedHandler } from "./cancel.js";
import {
  emitWorkflowEnd,
  readSessionEvents,
  workflowNameFromInstance,
  type SessionEvent,
} from "@hr-automation/tracker/session-events";

function sessionIndex(dir: string, workflow: string) {
  const events = readSessionEvents(dir);
  const startsByInstance = new Map<string, SessionEvent>();
  const endedInstances = new Set<string>();
  const browserPidsByInstance = new Map<string, Set<number>>();
  for (const event of events) {
    if (!event.workflowInstance) continue;
    if (workflowNameFromInstance(event.workflowInstance) !== workflow) continue;
    if (event.type === "workflow_start") startsByInstance.set(event.workflowInstance, event);
    if (event.type === "workflow_end") endedInstances.add(event.workflowInstance);
    if (event.type === "browser_launch" && typeof event.chromiumPid === "number") {
      const set = browserPidsByInstance.get(event.workflowInstance) ?? new Set<number>();
      set.add(event.chromiumPid);
      browserPidsByInstance.set(event.workflowInstance, set);
    }
  }

  return { startsByInstance, endedInstances, browserPidsByInstance };
}

type Sessions = ReturnType<typeof sessionIndex>;

async function closeStopped(dir: string, workflow: string, daemonPids: Set<number>, sessions: Sessions) {
  const { startsByInstance, endedInstances } = sessions;
  let phantomsCleared = 0;
  if (daemonPids.size > 0) {
    await sleep(250);
    const aliveAfterStop = await findAliveDaemons(workflow, dir);
    const survivedDaemonPids = new Set(aliveAfterStop.map((d) => d.pid));
    for (const daemonPid of daemonPids) {
      if (survivedDaemonPids.has(daemonPid)) continue;
      for (const [instance, startEvent] of startsByInstance) {
        if (endedInstances.has(instance)) continue;
        if (startEvent.pid !== daemonPid) continue;
        try {
          emitWorkflowEnd(instance, "failed", dir);
          endedInstances.add(instance);
          phantomsCleared += 1;
        } catch (err) {
          log.warn(
            `[/api/daemon/stop] failed to synthesize workflow_end for stopped daemon '${instance}': ${errorMessage(err)}`,
          );
        }
      }
    }
    if (phantomsCleared > 0) {
      log.step(
        `[/api/daemon/stop] closed ${phantomsCleared} ${workflow} session drawer instance(s) (daemon(s) gone from registry)`,
      );
    }
  }

  return phantomsCleared;
}

function killBrowsers(targetedInstances: Set<string>, browserPidsByInstance: Map<string, Set<number>>) {
  let browsersKilled = 0;
  for (const instance of targetedInstances) {
    const pids = browserPidsByInstance.get(instance);
    if (!pids) continue;
    for (const pid of pids) {
      try {
        process.kill(pid, 0);
      } catch {
        continue;
      }
      try {
        process.kill(pid, "SIGKILL");
        browsersKilled += 1;
      } catch (err) {
        log.warn(`[/api/daemon/stop] failed to SIGKILL chromium pid=${pid} instance='${instance}': ${errorMessage(err)}`);
      }
    }
  }
  return browsersKilled;
}

function signalProcesses(workflow: string, force: boolean, daemonPids: Set<number>, sessions: Sessions) {
  const { startsByInstance, endedInstances, browserPidsByInstance } = sessions;
  const ownPid = process.pid;
  const signal: NodeJS.Signals = force ? "SIGKILL" : "SIGTERM";
  let processesKilled = 0;
  const killedInstances: string[] = [];
  const targetedInstances = new Set<string>();

  for (const [instance, startEvent] of startsByInstance) {
    if (endedInstances.has(instance)) continue;
    const pid = startEvent.pid;
    if (!pid || pid === ownPid) continue;
    if (daemonPids.has(pid)) {
      if (force) targetedInstances.add(instance);
      continue;
    }
    try {
      process.kill(pid, 0);
    } catch {
      continue;
    }
    try {
      process.kill(pid, signal);
      processesKilled += 1;
      killedInstances.push(instance);
      targetedInstances.add(instance);
    } catch (err) {
      log.warn(`[/api/daemon/stop] failed to ${signal} pid=${pid} instance='${instance}': ${errorMessage(err)}`);
    }
  }

  const browsersKilled = force ? killBrowsers(targetedInstances, browserPidsByInstance) : 0;
  if (processesKilled > 0) {
    log.step(`[/api/daemon/stop] ${signal} sent to ${processesKilled} non-daemon ${workflow} process(es): ${killedInstances.join(", ")}`);
  }
  if (browsersKilled > 0) {
    log.step(`[/api/daemon/stop] SIGKILL'd ${browsersKilled} orphaned Chromium process(es) for ${workflow}`);
  }

  return { processesKilled, browsersKilled };
}

function closeDead(dir: string, workflow: string, sessions: Sessions) {
  const { startsByInstance, endedInstances } = sessions;
  const ownPid = process.pid;
  let phantomsCleared = 0;
  for (const [instance, startEvent] of startsByInstance) {
    if (endedInstances.has(instance)) continue;
    const pid = startEvent.pid;
    if (!pid || pid === ownPid) continue;
    try {
      process.kill(pid, 0);
      continue;
    } catch (error) {
      log.debug("Session process no longer available: " + errorMessage(error));
    }
    try {
      emitWorkflowEnd(instance, "failed", dir);
      endedInstances.add(instance);
      phantomsCleared += 1;
    } catch (err) {
      log.warn(`[/api/daemon/stop] failed to synthesize workflow_end for phantom '${instance}': ${errorMessage(err)}`);
    }
  }
  if (phantomsCleared > 0) {
    log.step(
      `[/api/daemon/stop] cleared ${phantomsCleared} phantom ${workflow} instance(s) from session drawer (pid probe)`,
    );
  }

  return phantomsCleared;
}

async function cancelQueued(dir: string, workflow: string) {
  let queuedCancelled = 0;

  try {
    const state = await readQueueState(workflow, dir);
    const cancelHandler = buildCancelQueuedHandler(dir);
    for (const item of state.queued) {
      const result = await cancelHandler({ workflow, id: item.id });
      if (result.ok) queuedCancelled += 1;
    }
    if (queuedCancelled > 0) {
      log.step(`[/api/daemon/stop] cancelled ${queuedCancelled} queued ${workflow} item(s) on force-stop`);
    }
  } catch (err) {
    log.warn(`[/api/daemon/stop] failed to cancel queued items: ${errorMessage(err)}`);
  }
  return queuedCancelled;
}

export async function stopWorkflow(dir: string, workflow: string, force: boolean) {
  const aliveDaemonsBefore = await findAliveDaemons(workflow, dir);
  const daemonPids = new Set(aliveDaemonsBefore.map((daemon) => daemon.pid));
  const daemonsStopped = await stopDaemons(workflow, force, dir);

  const sessions = sessionIndex(dir, workflow);
  const stopped = await closeStopped(dir, workflow, daemonPids, sessions);
  const { processesKilled, browsersKilled } = signalProcesses(workflow, force, daemonPids, sessions);
  const phantomsCleared = stopped + closeDead(dir, workflow, sessions);
  const queuedCancelled = force ? await cancelQueued(dir, workflow) : 0;
  return {
    ok: true,
    workflow,
    force,
    stopped: daemonsStopped + processesKilled,
    daemonsStopped,
    processesKilled,
    browsersKilled,
    queuedCancelled,
    phantomsCleared,
  };
}

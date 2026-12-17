import { log } from "@hr-automation/tracker/log";
import { daemonsDir } from "@hr-automation/tracker/paths";
import { existsSync, readdirSync } from "fs";

import {
  findAliveDaemons,
  spawnDaemon,
} from "../daemon/registry.js";

import { stopDaemons } from "../daemon/client.js";
import type { WorkerRow } from "../daemon/worker-store.js";
import {
  readSessionEvents,
  workflowNameFromInstance,
} from "@hr-automation/tracker/session-events";
import { openControlStores } from "./shared.js";

export interface WorkerCommandRequest {
  workerId: string;
}

export { discoverLockfileWorkflows, countItemsProcessed, workerToDaemonInfo, buildDaemonsListHandler, type DaemonInfo } from "./daemon-status.js";
export interface SpawnDaemonRequest {
  workflow: string;
  count?: number;
}

export interface StopDaemonsRequest {
  workflow?: string;
  force?: boolean;
}

export { buildStopDaemonInstanceHandler, shouldSynthesizeStopInstanceEnd, type StopDaemonInstanceRequest, type StopDaemonInstanceResult } from "./stop-instance.js";

async function requestDaemonStopWorker(worker: WorkerRow | null): Promise<boolean> {
  if (!worker?.port) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5_000);
  try {
    const res = await fetch(`http://127.0.0.1:${worker.port}/stop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ force: true }),
      signal: ctrl.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function enqueueWorkerLifecycleCommand(
  dir: string,
  workerId: string,
  commandType: "drain_worker" | "stop_worker",
): Promise<{ ok: true; commandId: string } | { ok: false; error: string; status?: number }> {
  if (!workerId) return { ok: false, error: "workerId is required", status: 400 };
  const stores = openControlStores(dir);
  const worker = stores.workerStore.getWorker(workerId);
  if (!worker) return { ok: false, error: "worker not found", status: 404 };
  const commandId = stores.workerStore.enqueueWorkerCommand({
    commandType,
    workflow: worker.workflow,
    targetWorkerId: worker.workerId,
    payload: { pid: worker.pid, instanceId: worker.instanceId },
  });
  if (commandType === "stop_worker") {
    void requestDaemonStopWorker(worker);
  }
  return { ok: true, commandId };
}

export function buildDrainWorkerHandler(dir: string) {
  return async (
    req: WorkerCommandRequest,
  ): Promise<{ ok: true; commandId: string } | { ok: false; error: string; status?: number }> =>
    enqueueWorkerLifecycleCommand(dir, req.workerId, "drain_worker");
}

export function buildStopWorkerHandler(dir: string) {
  return async (
    req: WorkerCommandRequest,
  ): Promise<{ ok: true; commandId: string } | { ok: false; error: string; status?: number }> =>
    enqueueWorkerLifecycleCommand(dir, req.workerId, "stop_worker");
}

export interface BrowserControlRequest {
  workflow: string;
  instance: string;
  systemId: string;
}

export type BrowserControlResult =
  | { ok: true; commandId: string }
  | { ok: false; error: string; status?: number };

function resolveInstanceDaemonPid(dir: string, workflow: string, instance: string): number | null {
  const events = readSessionEvents(dir);
  let pid: number | null = null;
  for (const event of events) {
    if (event.workflowInstance !== instance) continue;
    if (workflowNameFromInstance(event.workflowInstance) !== workflow) continue;
    if (event.type === "workflow_start") pid = event.pid;
  }
  return pid;
}

async function enqueueBrowserControlCommand(
  dir: string,
  req: BrowserControlRequest,
  commandType: "refresh_browser" | "reopen_browser" | "focus_browser" | "health_check" | "set_auto_recovery",
  extraPayload: Record<string, unknown> = {},
): Promise<BrowserControlResult> {
  const workflow = req.workflow?.trim();
  const instance = req.instance?.trim();
  const systemId = req.systemId?.trim();
  if (!workflow) return { ok: false, error: "workflow is required", status: 400 };
  if (!instance) return { ok: false, error: "instance is required", status: 400 };
  if (!systemId) return { ok: false, error: "systemId is required", status: 400 };
  const pid = resolveInstanceDaemonPid(dir, workflow, instance);
  if (pid == null) {
    return { ok: false, error: `no daemon start event found for instance '${instance}'`, status: 404 };
  }
  const stores = openControlStores(dir);
  try {
    const worker = stores.workerStore.listWorkers(workflow).find((w) => w.pid === pid);
    if (!worker) {
      return { ok: false, error: `no live worker for instance '${instance}' (pid=${pid})`, status: 404 };
    }
    const browser = stores.workerStore
      .listBrowserProcessesForWorker(worker.workerId)
      .find((b) => b.systemId === systemId);
    const commandId = stores.workerStore.enqueueWorkerCommand({
      commandType,
      workflow,
      targetWorkerId: worker.workerId,
      ...(browser ? { targetBrowserProcessId: browser.browserProcessId } : {}),
      payload: { systemId, ...extraPayload },
    });
    return { ok: true, commandId };
  } finally {
    try {
      stores.taskStore.close();
    } catch { log.debug("Control store close failed") }
  }
}

export function buildRefreshBrowserHandler(dir: string) {
  return (req: BrowserControlRequest): Promise<BrowserControlResult> =>
    enqueueBrowserControlCommand(dir, req, "refresh_browser");
}

export function buildReopenBrowserHandler(dir: string) {
  return (req: BrowserControlRequest): Promise<BrowserControlResult> =>
    enqueueBrowserControlCommand(dir, req, "reopen_browser");
}

export function buildFocusBrowserHandler(dir: string) {
  return (req: BrowserControlRequest): Promise<BrowserControlResult> =>
    enqueueBrowserControlCommand(dir, req, "focus_browser");
}

export function buildHealthCheckBrowserHandler(dir: string) {
  return (req: BrowserControlRequest): Promise<BrowserControlResult> =>
    enqueueBrowserControlCommand(dir, req, "health_check");
}

export function buildSetAutoRecoveryHandler(dir: string) {
  return (req: BrowserControlRequest & { paused: boolean }): Promise<BrowserControlResult> =>
    enqueueBrowserControlCommand(dir, req, "set_auto_recovery", { paused: req.paused ? "true" : "false" });
}

export async function resolveBrowserDaemonPort(
  dir: string,
  workflow: string,
  instance: string,
): Promise<number | null> {
  const pid = resolveInstanceDaemonPid(dir, workflow, instance);
  if (pid == null) return null;
  const alive = await findAliveDaemons(workflow, dir);
  const target = alive.find((d) => d.pid === pid);
  return target?.port ?? null;
}

export function buildDaemonsSpawnHandler(dir: string) {
  return async (
    req: SpawnDaemonRequest,
  ): Promise<{ ok: true; spawned: number } | { ok: false; error: string }> => {
    if (!req.workflow) return { ok: false, error: "workflow is required" };
    const count = Math.max(1, Math.min(4, req.count ?? 1));
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      try {
        await spawnDaemon(req.workflow, dir);
        spawned++;
      } catch (err) {
        return {
          ok: false,
          error: `spawned ${spawned} of ${count} before failure: ${
            err instanceof Error ? err.message : String(err)
          }`,
        };
      }
    }
    return { ok: true, spawned };
  };
}

export function buildDaemonsStopHandler(dir: string) {
  return async (
    req: StopDaemonsRequest,
  ): Promise<{ ok: true; stopped: number } | { ok: false; error: string }> => {
    const force = req.force === true;
    if (req.workflow) {
      const stopped = await stopDaemons(req.workflow, force, dir);
      return { ok: true, stopped };
    }
    const d = daemonsDir(dir);
    if (!existsSync(d)) return { ok: true, stopped: 0 };
    const names = new Set<string>();
    for (const file of readdirSync(d)) {
      const m = /^([^-]+(?:-[^-]+)*)-([a-f0-9]+)\.lock\.json$/.exec(file);
      if (m) names.add(m[1]);
    }
    let total = 0;
    for (const wf of names) {
      const stopped = await stopDaemons(wf, force, dir);
      total += stopped;
    }
    return { ok: true, stopped: total };
  };
}

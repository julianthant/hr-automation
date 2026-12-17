import { daemonsDir } from "@hr-automation/tracker/paths";
import { existsSync, readFileSync, readdirSync } from "fs";
import { request as httpRequest } from "http";
import { join } from "path";

import {
  findAliveDaemons,
} from "../daemon/registry.js";
import {
  queueFilePath,
} from "../daemon/queue.js";
import type { Daemon } from "@hr-automation/contracts/daemon";
import type { BrowserProcessRow, ControlWorkerStore, WorkerRow } from "../daemon/worker-store.js";

import { openControlStores } from "./shared.js";
import type { ControlTaskStore } from "../task-store/index.js";
export interface DaemonInfo {
  workflow: string;
  workerId: string;
  pid: number;
  port: number | null;
  instanceId: string | null;
  startedAt: string;
  uptimeMs: number;
  itemsProcessed: number;
  currentItem: string | null;
  currentRunId: string | null;
  currentTaskId: string | null;
  currentAttemptId: string | null;
  phase: string;
  status: string;
  heartbeatAgeMs: number | null;
  browserProcesses: Array<{
    browserProcessId: string;
    systemId: string;
    pid: number;
    status: string;
  }>;
  lockfileAlive: boolean;
}

async function probeDaemonStatus(
  daemon: Daemon,
  timeoutMs = 1000,
): Promise<{ phase?: string; currentItem?: string | null; currentRunId?: string | null }> {
  return new Promise((resolve) => {
    const reqHttp = httpRequest(
      {
        host: "127.0.0.1",
        port: daemon.port,
        path: "/status",
        method: "GET",
        timeout: timeoutMs,
      },
      (resHttp) => {
        let body = "";
        resHttp.on("data", (chunk) => (body += chunk));
        resHttp.on("end", () => {
          try {
            const parsed = JSON.parse(body) as {
              phase?: string;
              inFlight?: string | { id?: string } | null;
              inFlightRunId?: string | null;
            };
            const currentItem =
              typeof parsed.inFlight === "string"
                ? parsed.inFlight
                : parsed.inFlight?.id ?? null;
            resolve({
              phase: parsed.phase,
              currentItem,
              currentRunId: parsed.inFlightRunId ?? null,
            });
          } catch {
            resolve({});
          }
        });
      },
    );
    reqHttp.on("error", () => resolve({}));
    reqHttp.on("timeout", () => {
      reqHttp.destroy();
      resolve({});
    });
    reqHttp.end();
  });
}

export function countItemsProcessed(instanceId: string, queueLines: string[]): number {
  let count = 0;
  const runIdsForInstance = new Set<string>();
  for (const line of queueLines) {
    if (!line.trim()) continue;
    let ev: import("@hr-automation/contracts/daemon").QueueEvent;
    try {
      ev = JSON.parse(line) as import("@hr-automation/contracts/daemon").QueueEvent;
    } catch {
      continue;
    }
    if (ev.type === "claim" && ev.claimedBy === instanceId) {
      runIdsForInstance.add(ev.runId);
    } else if ((ev.type === "done" || ev.type === "failed") && runIdsForInstance.has(ev.runId)) {
      count++;
    }
  }
  return count;
}

export function discoverLockfileWorkflows(dir: string): string[] {
  const d = daemonsDir(dir);
  if (!existsSync(d)) return [];
  const names = new Set<string>();
  for (const file of readdirSync(d)) {
    if (!file.endsWith(".lock.json") || file.includes(".lock.json.tmp")) continue;
    try {
      const lock = JSON.parse(readFileSync(join(d, file), "utf-8")) as { workflow?: string };
      if (typeof lock.workflow === "string") names.add(lock.workflow);
    } catch { continue }
  }
  return [...names];
}

export function workerToDaemonInfo(args: {
  worker: WorkerRow;
  matchingLock?: Daemon;
  currentItem: string | null;
  currentRunId: string | null;
  itemsProcessed: number;
  browserProcesses: BrowserProcessRow[];
}): DaemonInfo {
  const { worker, matchingLock, browserProcesses } = args;
  const startedMs = Date.parse(worker.startedAt);
  const heartbeatMs = worker.lastHeartbeatAt ? Date.parse(worker.lastHeartbeatAt) : NaN;
  return {
    workflow: worker.workflow ?? "",
    workerId: worker.workerId,
    pid: worker.pid,
    port: worker.port ?? matchingLock?.port ?? null,
    instanceId: worker.instanceId ?? matchingLock?.instanceId ?? null,
    startedAt: worker.startedAt,
    uptimeMs: Number.isFinite(startedMs) ? Date.now() - startedMs : 0,
    itemsProcessed: args.itemsProcessed,
    currentItem: args.currentItem,
    currentRunId: args.currentRunId,
    currentTaskId: worker.currentTaskId ?? null,
    currentAttemptId: worker.currentAttemptId ?? null,
    phase: worker.phase,
    status: worker.status,
    heartbeatAgeMs: Number.isFinite(heartbeatMs) ? Date.now() - heartbeatMs : null,
    browserProcesses: browserProcesses.map((browser) => ({
      browserProcessId: browser.browserProcessId,
      systemId: browser.systemId,
      pid: browser.pid,
      status: browser.status,
    })),
    lockfileAlive: Boolean(matchingLock),
  };
}

export function buildDaemonsListHandler(dir: string) {
  return async (workflow?: string): Promise<DaemonInfo[]> => {
    const stores = openControlStores(dir);
    const lockfileWorkflows = discoverLockfileWorkflows(dir);
    for (const stale of stores.workerStore.listStaleWorkers({})) {
      if (workflow && stale.workflow !== workflow) continue;
      stores.workerStore.markWorkerStatus({
        workerId: stale.workerId,
        status: "stale",
        phase: stale.phase,
      });
    }
    const workers = stores.workerStore
      .listWorkers(workflow)
      .filter((worker) => worker.kind === "daemon" && (!workflow || worker.workflow === workflow));
    const workerWorkflows = new Set(workers.map((worker) => worker.workflow).filter(Boolean) as string[]);
    const workflows = workflow ? [workflow] : [...new Set([...lockfileWorkflows, ...workerWorkflows])];
    const out: DaemonInfo[] = [];
    const aliveByWorkflow = new Map<string, Daemon[]>();
    const aliveResults = await Promise.all(
      workflows.map(async (wf) => [wf, await findAliveDaemons(wf, dir)] as const),
    );
    for (const [wf, alive] of aliveResults) aliveByWorkflow.set(wf, alive);
    const queueLinesByWorkflow = new Map<string, string[]>();
    for (const wf of workflows) {
      try {
        const text = readFileSync(queueFilePath(wf, dir), "utf-8");
        queueLinesByWorkflow.set(wf, text.split("\n").filter(Boolean));
      } catch {
        queueLinesByWorkflow.set(wf, []);
      }
    }
    appendWorkerStatuses(workers, aliveByWorkflow, stores, out, queueLinesByWorkflow);
    await appendUnregisteredDaemons(workflows, aliveByWorkflow, workers, out, queueLinesByWorkflow);
    return out;
  };
}

async function appendUnregisteredDaemons(workflows: string[], aliveByWorkflow: Map<string, Daemon[]>, workers: WorkerRow[], out: DaemonInfo[], queueLinesByWorkflow: Map<string, string[]>) {
  const lockfileOnlyDaemons: Array<{ wf: string; d: Daemon; }> = [];
  for (const wf of workflows) {
    for (const d of aliveByWorkflow.get(wf) ?? []) {
      if (workers.some((worker) => worker.instanceId === d.instanceId || worker.pid === d.pid)) continue;
      lockfileOnlyDaemons.push({ wf, d });
    }
  }
  const statuses = await Promise.all(lockfileOnlyDaemons.map(({ d }) => probeDaemonStatus(d)));
  for (let i = 0; i < lockfileOnlyDaemons.length; i++) {
    const { wf, d } = lockfileOnlyDaemons[i];
    const status = statuses[i];
    out.push({
      workflow: d.workflow,
      workerId: d.instanceId,
      pid: d.pid,
      port: d.port,
      instanceId: d.instanceId,
      startedAt: d.startedAt,
      uptimeMs: Date.now() - new Date(d.startedAt).getTime(),
      itemsProcessed: countItemsProcessed(d.instanceId, queueLinesByWorkflow.get(wf) ?? []),
      currentItem: status.currentItem ?? null,
      currentRunId: status.currentRunId ?? null,
      currentTaskId: null,
      currentAttemptId: null,
      phase: status.phase ?? "unknown",
      status: "alive",
      heartbeatAgeMs: null,
      browserProcesses: [],
      lockfileAlive: true,
    });
  }
}

function appendWorkerStatuses(workers: WorkerRow[], aliveByWorkflow: Map<string, Daemon[]>, stores: { taskStore: ControlTaskStore; workerStore: ControlWorkerStore; }, out: DaemonInfo[], queueLinesByWorkflow: Map<string, string[]>) {
  for (const worker of workers) {
    const wf = worker.workflow ?? "";
    const alive = aliveByWorkflow.get(wf) ?? [];
    const matchingLock = alive.find((d) => (worker.instanceId && d.instanceId === worker.instanceId) || d.pid === worker.pid
    );
    const terminalWithoutLiveLock = (worker.status === "dead" || worker.status === "stopped" || worker.status === "stale")
      && !matchingLock
      && !worker.currentTaskId
      && !worker.currentAttemptId;
    if (terminalWithoutLiveLock) continue;
    const currentTask = worker.currentTaskId ? stores.taskStore.getTask(worker.currentTaskId) : null;
    const currentAttempt = worker.currentAttemptId ? stores.taskStore.getAttempt(worker.currentAttemptId) : null;
    const browserProcesses = stores.workerStore.listBrowserProcessesForWorker(worker.workerId);
    out.push(workerToDaemonInfo({
      worker,
      matchingLock,
      currentItem: currentTask?.itemId ?? null,
      currentRunId: currentAttempt?.runId ?? currentTask?.currentRunId ?? currentTask?.runId ?? null,
      itemsProcessed: worker.instanceId
        ? countItemsProcessed(worker.instanceId, queueLinesByWorkflow.get(wf) ?? [])
        : 0,
      browserProcesses,
    }));
  }
}

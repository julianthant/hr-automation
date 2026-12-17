import {
  readSessionEvents,
  workflowNameFromInstance,
  type SessionEvent,
} from "../session-events.js";
import type { TrackerEntry } from "../jsonl.js";
import { isIdleRefreshSystem } from "@hr-automation/domain/idle-refresh";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";
import type { BrowserState, DuoQueueEntry, SessionState, WorkflowInstanceState } from "@hr-automation/contracts/session-state";
export type { BrowserState, DuoQueueEntry, SessionState, SessionInfo, WorkflowInstanceState } from "@hr-automation/contracts/session-state";

export function getEventSortKey(e: { timestamp?: string; ts?: number }): string {
  if (typeof e.timestamp === "string" && e.timestamp.length > 0) return e.timestamp;
  if (typeof e.ts === "number" && Number.isFinite(e.ts)) return new Date(e.ts).toISOString();
  return "";
}

export function resolveInstanceForRun(
  trackers: Array<Pick<TrackerEntry, "runId" | "data">>,
  runId: string,
): string | undefined {
  if (!runId) return undefined;
  for (const t of trackers) {
    if (t.runId !== runId) continue;
    const instance = t.data?.instance;
    if (typeof instance === "string" && instance.length > 0) return instance;
  }
  return undefined;
}

function firstInstanceFromEntries(
  entries: Array<Pick<TrackerEntry, "data">>,
): string | undefined {
  for (const t of entries) {
    const instance = t.data?.instance;
    if (typeof instance === "string" && instance.length > 0) return instance;
  }
  return undefined;
}

export function resolveInstanceForOperationCoordinator(
  trackers: Array<Pick<TrackerEntry, "runId" | "parentRunId" | "data">>,
  coordinatorRunId: string,
): string | undefined {
  const direct = resolveInstanceForRun(trackers, coordinatorRunId);
  if (direct) return direct;
  for (const t of trackers) {
    if (t.parentRunId !== coordinatorRunId) continue;
    const instance = t.data?.instance;
    if (typeof instance === "string" && instance.length > 0) return instance;
  }
  return undefined;
}

type RunEntry = Pick<TrackerEntry, "runId" | "parentRunId" | "status" | "data" | "timestamp">;

function runScope(trackers: RunEntry[], runId: string) {
  let archetypeEntry: RunEntry | undefined;
  const ownEntries: RunEntry[] = [];
  const childEntries: RunEntry[] = [];
  for (const t of trackers) {
    if (t.runId === runId) {
      archetypeEntry ??= t;
      ownEntries.push(t);
    }
    if (t.parentRunId === runId) childEntries.push(t);
  }
  const archetype = archetypeEntry ? resolveRowArchetype(archetypeEntry) : undefined;

  const ownInstance = firstInstanceFromEntries(ownEntries);
  const instance =
    archetype === "operation"
      ? ownInstance ?? firstInstanceFromEntries(childEntries)
      : ownInstance;

  const runEntries =
    archetype === "operation" ? [...ownEntries, ...childEntries] : ownEntries;
  const memberRunIds = new Set(
    childEntries
      .filter((t) => typeof t.runId === "string" && (t.runId).length > 0)
      .map((t) => t.runId as string),
  );
  return { archetype, ownEntries, instance, runEntries, memberRunIds };
}

export function filterEventsForRun(
  events: SessionEvent[],
  trackers: RunEntry[],
  runId: string,
  runEndFallback: number = Date.now(),
): SessionEvent[] {
  const direct = events.filter((e) => e.runId === runId);

  const { archetype, ownEntries, instance, runEntries, memberRunIds } = runScope(trackers, runId);
  let batchScope: SessionEvent[] = [];
  if (archetype !== "operation-member" && instance && runEntries.length > 0) {
    const trackerTimes = runEntries
      .map((t) => new Date(t.timestamp).getTime())
      .filter((n) => Number.isFinite(n));
    const directTimes = direct
      .map((e) => new Date(getEventSortKey(e)).getTime())
      .filter((n) => Number.isFinite(n));
    const runStart = Math.min(...trackerTimes);

    const terminationEntries = ownEntries;
    const terminated = terminationEntries.some(
      (t) => t.status === "done" || t.status === "failed" || t.status === "skipped",
    );
    const lastTrackerTs = Math.max(...trackerTimes);
    const runEnd = terminated
      ? Math.max(lastTrackerTs, ...(directTimes.length > 0 ? directTimes : []))
      : Math.max(
          lastTrackerTs,
          ...(directTimes.length > 0 ? directTimes : []),
          runEndFallback,
        );
    batchScope = events.filter((e) => {

      if (e.type === "daemon_log") return false;
      if (e.runId) return false;
      if (e.workflowInstance !== instance) return false;
      const ets = new Date(getEventSortKey(e)).getTime();
      if (!Number.isFinite(ets)) return false;
      return ets >= runStart && ets <= runEnd;
    });
  }

  let memberLifecycle: SessionEvent[] = [];
  if (archetype === "operation" && memberRunIds.size > 0) {
    memberLifecycle = events.filter(
      (e) => e.type === "item_start" && typeof e.runId === "string" && memberRunIds.has(e.runId),
    );
  }

  const merged = [...direct, ...batchScope, ...memberLifecycle];
  merged.sort((a, b) => getEventSortKey(a).localeCompare(getEventSortKey(b)));
  return merged;
}

const CRASH_ON_LAUNCH_WINDOW_MS = 15 * 60 * 1000;

type WorkflowMap = Map<string, WorkflowInstanceState>;

function applyLifecycle(wfMap: WorkflowMap, inst: string, e: SessionEvent) {
  if (e.type === "workflow_start") {
    wfMap.set(inst, {
      instance: inst,
      workflow: workflowNameFromInstance(inst),
      startedAt: e.timestamp,
      pid: e.pid,
      active: true,
      pidAlive: true,
      currentItemId: null,
      currentTraceId: null,
      itemInFlight: false,
      currentStep: null,
      finalStatus: null,
      sessions: [],
    });
  }
  if (e.type === "workflow_end") {
    const wf = wfMap.get(inst);
    if (wf) {
      wf.active = false;
      wf.finalStatus = e.finalStatus ?? null;
    }
  }
  if (e.type === "step_change" && e.currentStep) {
    const wf = wfMap.get(inst);
    if (wf) wf.currentStep = e.currentStep!;
  }
  if (e.type === "session_create" && e.sessionId) {
    const wf = wfMap.get(inst);
    if (wf && !wf.sessions.find((s) => s.sessionId === e.sessionId)) {
      wf.sessions.push({ sessionId: e.sessionId, browsers: [] });
    }
  }
  if (e.type === "browser_launch" && e.sessionId && e.browserId && e.system) {
    const wf = wfMap.get(inst);
    const sess = wf?.sessions.find((s) => s.sessionId === e.sessionId);
    if (sess && !sess.browsers.find((b) => b.browserId === e.browserId)) {
      sess.browsers.push({ browserId: e.browserId, system: e.system, authState: "idle" });
    }
  }
  if (e.type === "browser_close" && e.browserId) {
    const wf = wfMap.get(inst);
    if (wf) {
      for (const sess of wf.sessions) {
        sess.browsers = sess.browsers.filter((b) => b.browserId !== e.browserId);
      }
    }
  }
}

const HEALTH_HISTORY_CAP = 6;

function applyHealth(wfMap: WorkflowMap, inst: string, e: SessionEvent) {
  if (e.type === "browser_health" && e.browserId) {
    const b = findBrowser(wfMap, inst, e.browserId);
    const status = e.data?.status as BrowserState["health"] | undefined;
    if (b && status) {
      b.health = status;
      if (e.data?.url) b.url = e.data.url;
      if (e.data?.paused !== undefined) b.autoRecoveryPaused = e.data.paused === "true";
      if (status === "unhealthy" || status === "failed") {
        if (e.data?.reason) b.lastError = e.data.reason;
      } else {

        delete b.lastError;
      }

      const hist = (b.healthHistory ??= []);
      const last = hist[hist.length - 1];
      if (!last || last.status !== status) {
        hist.push({ at: e.timestamp, status, ...(e.data?.reason ? { reason: e.data.reason } : {}) });
        if (hist.length > HEALTH_HISTORY_CAP) hist.splice(0, hist.length - HEALTH_HISTORY_CAP);
      }
    }
  }
}

function applyAuthentication(wfMap: WorkflowMap, inst: string, e: SessionEvent) {
  if (e.type === "auth_start" && e.browserId) {
    const b = findBrowser(wfMap, inst, e.browserId);
    if (b) b.authState = "authenticating";
  }
  if (e.type === "auth_complete" && e.browserId) {
    const b = findBrowser(wfMap, inst, e.browserId);
    if (b) b.authState = "authed";
    const sys = e.system ?? b?.system;
    if (sys && isIdleRefreshSystem(sys)) {
      const wf = wfMap.get(inst);
      if (wf) {
        const ts = e.timestamp;
        const map = (wf.idleBySystem ??= {});
        const cur = map[sys];
        const refreshing = cur?.refreshing ?? false;
        if (!cur?.lastTouchAt || ts.localeCompare(cur.lastTouchAt) >= 0) {
          map[sys] = { lastTouchAt: ts, refreshing };
        }
      }
    }
  }
  if (e.type === "auth_failed" && e.browserId) {
    const b = findBrowser(wfMap, inst, e.browserId);
    if (b) b.authState = "failed";
  }
  if (e.type === "duo_request" && e.browserId) {
    const b = findBrowser(wfMap, inst, e.browserId);
    if (b) b.authState = "duo_waiting";
  }
  if (e.type === "duo_complete" && e.browserId) {
    const b = findBrowser(wfMap, inst, e.browserId);
    if (b && b.authState === "duo_waiting") b.authState = "authed";
  }
}

function applyActivity(wfMap: WorkflowMap, inst: string, e: SessionEvent) {
  if (e.type === "item_start" && e.currentItemId) {
    const wf = wfMap.get(inst);
    if (wf) {
      wf.currentItemId = e.currentItemId!;
      if (e.traceId) wf.currentTraceId = e.traceId;
      wf.itemInFlight = true;
    }
  }
  if (e.type === "item_complete") {
    const wf = wfMap.get(inst);
    if (wf) wf.itemInFlight = false;
  }
  if (e.type === "daemon_phase" && e.data?.phase) {
    const wf = wfMap.get(inst);
    const p = e.data.phase;
    if (wf && (p === "idle" || p === "keepalive")) wf.daemonPhase = p;
  }
  if (e.type === "daemon_log" && e.data?.message) {
    const wf = wfMap.get(inst);
    if (wf) {
      (wf.recentDaemonLogs ??= []).push({
        ts: getEventSortKey(e),
        level: e.data.level ?? "step",
        message: e.data.message,
      });
      if (wf.recentDaemonLogs.length > 30) {
        wf.recentDaemonLogs = wf.recentDaemonLogs.slice(-30);
      }
    }
  }
  if (e.type === "idle_signal") {
    const wf = wfMap.get(inst);
    if (!wf) return;
    const sys = e.system;
    if (!sys) return;
    const kind = e.data?.kind;
    const map = (wf.idleBySystem ??= {});
    if (kind === "touch" || kind === "refresh_end") {
      map[sys] = { lastTouchAt: e.timestamp, refreshing: false };
    } else if (kind === "refresh_start") {
      const prevTouch = map[sys]?.lastTouchAt ?? e.timestamp;
      map[sys] = { lastTouchAt: prevTouch, refreshing: true };
    }
  }
}

function markLaunchFailures(events: SessionEvent[], wfMap: WorkflowMap) {
  const instancesWithBrowserLaunch = new Set<string>();
  const workflowEndTimestamps = new Map<string, string>();
  for (const e of events) {
    if (e.type === "browser_launch" && e.workflowInstance) {
      instancesWithBrowserLaunch.add(e.workflowInstance);
    }
    if (e.type === "workflow_end" && e.workflowInstance && e.timestamp) {
      workflowEndTimestamps.set(e.workflowInstance, e.timestamp);
    }
  }
  const now = Date.now();
  for (const wf of wfMap.values()) {
    if (wf.finalStatus !== "failed") continue;
    if (instancesWithBrowserLaunch.has(wf.instance)) continue;
    const endTs = workflowEndTimestamps.get(wf.instance);
    if (!endTs) continue;
    const ageMs = now - Date.parse(endTs);
    if (Number.isFinite(ageMs) && ageMs <= CRASH_ON_LAUNCH_WINDOW_MS) {
      wf.crashedOnLaunch = true;
    }
  }
}

function pendingDuo(events: SessionEvent[]) {
  const resolved = new Set<string>();
  for (const e of events) {
    if ((e.type === "duo_complete" || e.type === "duo_timeout") && e.duoRequestId) {
      resolved.add(e.duoRequestId);
    }
  }
  const duoQueue: DuoQueueEntry[] = [];
  let pos = 1;
  for (const e of events) {
    if (e.type === "duo_request" && e.duoRequestId && !resolved.has(e.duoRequestId)) {
      const started = events.some(
        (s) => s.type === "duo_start" && s.duoRequestId === e.duoRequestId,
      );
      duoQueue.push({
        position: pos++,
        requestId: e.duoRequestId,
        system: e.system || "",
        instance: e.workflowInstance,
        state: started ? "active" : "waiting",
      });
    }
  }
  return duoQueue;
}

export function rebuildSessionState(dir?: string): SessionState {
  const events = dir ? readSessionEvents(dir) : readSessionEvents();

  const wfMap = new Map<string, WorkflowInstanceState>();
  for (const e of events) {
    const inst = e.workflowInstance;
    if (!inst) continue;

    applyLifecycle(wfMap, inst, e);
    applyHealth(wfMap, inst, e);
    applyAuthentication(wfMap, inst, e);
    applyActivity(wfMap, inst, e);
  }
  markLaunchFailures(events, wfMap);
  const duoQueue = pendingDuo(events);
  const workflows = [...wfMap.values()];
  for (const wf of workflows) {
    for (const sess of wf.sessions) {
      for (const b of sess.browsers) {
        const hasPendingDuo = duoQueue.some(
          (d) => d.instance === wf.instance && d.system === b.system,
        );
        if (hasPendingDuo && (b.authState === "authenticating" || b.authState === "idle")) {
          b.authState = "duo_waiting";
        }
      }
    }
  }

  const ownPid = process.pid;
  for (const wf of workflows) {

    const starts = events.filter(
      (e: SessionEvent) => e.type === "workflow_start" && e.workflowInstance === wf.instance,
    );
    const startEv = starts[starts.length - 1];
    if (!startEv) { wf.pidAlive = false; continue; }
    if (startEv.pid === ownPid && wf.finalStatus !== null) {
      wf.pidAlive = false;
      continue;
    }
    try { process.kill(startEv.pid, 0); wf.pidAlive = true; }
    catch { wf.pidAlive = false; }
  }

  return { workflows, duoQueue };
}

export function filterLiveSessionState(state: SessionState): SessionState {
  const liveInstances = new Set<string>();
  const workflows = state.workflows.filter((workflow) => {
    const visible = (workflow.active && workflow.pidAlive) || workflow.crashedOnLaunch === true;
    if (visible) liveInstances.add(workflow.instance);
    return visible;
  });
  return {
    workflows,
    duoQueue: state.duoQueue.filter((entry) => liveInstances.has(entry.instance)),
  };
}

function findBrowser(
  wfMap: Map<string, WorkflowInstanceState>,
  instance: string,
  browserId: string,
): BrowserState | undefined {
  const wf = wfMap.get(instance);
  if (!wf) return undefined;
  for (const sess of wf.sessions) {
    const b = sess.browsers.find((b) => b.browserId === browserId);
    if (b) return b;
  }
  return undefined;
}

import { registerDashboardCacheReset } from "./test-caches.js";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_DIR, dateLocal } from "./jsonl-core.js";
import {
  parseSessionFilename,
  sessionFilePath,
  sessionsDir,
} from "./paths.js";
import { getLogRunId } from "./log-context.js";
import { trackerWarn } from "./log-sink.js";
import { appendJsonlWithSource } from "./state/jsonl-source.js";
import { applySessionEventLive } from "./state/runtime.js";

export type {
  SessionEvent,
  SessionEventType,
  ScreenshotSessionEvent,
} from "@hr-automation/contracts/session-events";
import type { SessionEvent } from "@hr-automation/contracts/session-events";

interface SessionFileCache {
  mtimeMs: number;
  size: number;
  events: SessionEvent[];
}
const SESSION_EVENTS_CACHE_MAX = 64;
const sessionEventsCache = new Map<string, SessionFileCache>();

export function __resetSessionEventsCacheForTests(): void {
  sessionEventsCache.clear();
}
registerDashboardCacheReset(__resetSessionEventsCacheForTests);

export function getSessionsFilePath(dir: string = DEFAULT_DIR): string {
  return getSessionsFilePathForDate(dateLocal(), dir);
}

export function getSessionsFilePathForDate(
  date: string,
  dir: string = DEFAULT_DIR,
): string {
  return sessionFilePath(date, dir);
}

export function emitSessionEvent(
  event: Omit<SessionEvent, "timestamp" | "pid">,
  dir: string = DEFAULT_DIR,
): void {
  const runId = event.runId ?? getLogRunId();
  const full: SessionEvent = {
    ...event,
    ...(runId ? { runId } : {}),
    timestamp: new Date().toISOString(),
    pid: process.pid,
  };

  const trackerDate = dateLocal(new Date(full.timestamp));
  const path = getSessionsFilePathForDate(trackerDate, dir);
  const source = appendJsonlWithSource(path, full, {
    sourceKind: "session",
    trackerDate,
  });
  applySessionEventLive(full, source, dir);
}

export function readSessionEvents(dir: string = DEFAULT_DIR): SessionEvent[] {
  const out: SessionEvent[] = [];
  const sessions = sessionsDir(dir);
  let files: string[];
  try {
    files = readdirSync(sessions).filter((f) => parseSessionFilename(f) !== null);
  } catch {
    return out;
  }

  files.sort();
  for (const f of files) {
    const filePath = join(sessions, f);
    let stat: { mtimeMs: number; size: number };
    try {
      stat = statSync(filePath);
    } catch {
      continue;
    }
    const cached = sessionEventsCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {

      sessionEventsCache.delete(filePath);
      sessionEventsCache.set(filePath, cached);
      for (const ev of cached.events) out.push(ev);
      continue;
    }

    const events: SessionEvent[] = [];
    let raw: string;
    try {
      raw = readFileSync(filePath, "utf-8");
    } catch {
      continue;
    }
    for (const [i, line] of raw.split("\n").entries()) {
      if (!line) continue;
      try {
        events.push(JSON.parse(line) as SessionEvent);
      } catch (err) {
        trackerWarn(
          `[session-events] skipping malformed JSONL line ${i + 1} in ${filePath}: ${(err as Error).message} (raw: ${line.slice(0, 80)})`,
        );
      }
    }

    sessionEventsCache.delete(filePath);
    sessionEventsCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, events });
    if (sessionEventsCache.size > SESSION_EVENTS_CACHE_MAX) {
      const oldestKey = sessionEventsCache.keys().next().value;
      if (oldestKey !== undefined) sessionEventsCache.delete(oldestKey);
    }
    for (const ev of events) out.push(ev);
  }
  return out;
}

export function emitWorkflowStart(instance: string, dir?: string): void {
  emitSessionEvent({ type: "workflow_start", workflowInstance: instance }, dir);
}

export function emitWorkflowEnd(instance: string, finalStatus?: "done" | "failed", dir?: string): void {
  emitSessionEvent({ type: "workflow_end", workflowInstance: instance, finalStatus }, dir);
}

export function emitStepChange(instance: string, step: string, dir?: string, _workflow?: string): void {
  const resolvedDir = dir ?? DEFAULT_DIR;
  emitSessionEvent({ type: "step_change", workflowInstance: instance, currentStep: step }, resolvedDir);
}

export function emitSessionCreate(instance: string, sessionId: string, dir?: string): void {
  emitSessionEvent({ type: "session_create", workflowInstance: instance, sessionId }, dir);
}

export function emitSessionClose(instance: string, sessionId: string, dir?: string): void {
  emitSessionEvent({ type: "session_close", workflowInstance: instance, sessionId }, dir);
}

export function emitBrowserLaunch(
  instance: string,
  sessionId: string,
  browserId: string,
  system: string,
  dir?: string,
  chromiumPid?: number,
): void {
  emitSessionEvent(
    {
      type: "browser_launch",
      workflowInstance: instance,
      sessionId,
      browserId,
      system,
      ...(typeof chromiumPid === "number" ? { chromiumPid } : {}),
    },
    dir,
  );
}

export function emitBrowserClose(instance: string, browserId: string, system: string, dir?: string): void {
  emitSessionEvent({ type: "browser_close", workflowInstance: instance, browserId, system }, dir);
}

export type BrowserHealthStatus = "healthy" | "unhealthy" | "refreshing" | "failed";

export function emitBrowserHealth(
  instance: string,
  browserId: string,
  system: string,
  status: BrowserHealthStatus,
  reason?: string,
  dir?: string,
  url?: string,
  paused?: boolean,
): void {
  emitSessionEvent(
    {
      type: "browser_health",
      workflowInstance: instance,
      browserId,
      system,
      data: {
        status,
        ...(reason ? { reason } : {}),
        ...(url ? { url } : {}),
        ...(paused !== undefined ? { paused: paused ? "true" : "false" } : {}),
      },
    },
    dir,
  );
}

export function emitAuthStart(instance: string, browserId: string, system: string, dir?: string): void {
  emitSessionEvent({ type: "auth_start", workflowInstance: instance, browserId, system }, dir);
}

export function emitAuthComplete(instance: string, browserId: string, system: string, dir?: string): void {
  emitSessionEvent({ type: "auth_complete", workflowInstance: instance, browserId, system }, dir);
}

export function emitAuthFailed(instance: string, browserId: string, system: string, dir?: string): void {
  emitSessionEvent({ type: "auth_failed", workflowInstance: instance, browserId, system }, dir);
}

export type IdleSignalKind = "touch" | "refresh_start" | "refresh_end";

export function emitIdleSignal(
  instance: string,
  dir: string | undefined,
  system: string,
  kind: IdleSignalKind,
): void {
  emitSessionEvent(
    { type: "idle_signal", workflowInstance: instance, system, data: { kind } },
    dir,
  );
}

export function emitDaemonPhase(instance: string, phase: "idle" | "keepalive", dir?: string): void {
  emitSessionEvent(
    { type: "daemon_phase", workflowInstance: instance, data: { phase } },
    dir,
  );
}

export function emitDaemonLog(
  instance: string,
  level: string,
  message: string,
  dir?: string,
  data: Record<string, string> = {},
): void {
  emitSessionEvent(
    { type: "daemon_log", workflowInstance: instance, data: { level, message, ...data } },
    dir,
  );
}

export function emitItemStart(
  instance: string,
  itemId: string,
  dir?: string,
  runId?: string,
  traceId?: string,
): void {
  emitSessionEvent({
    type: "item_start",
    workflowInstance: instance,
    currentItemId: itemId,
    ...(runId ? { runId } : {}),
    ...(traceId ? { traceId } : {}),
  }, dir);
}

export function emitItemComplete(instance: string, itemId: string, dir?: string, runId?: string): void {
  emitSessionEvent({
    type: "item_complete",
    workflowInstance: instance,
    currentItemId: itemId,
    ...(runId ? { runId } : {}),
  }, dir);
}

export function emitItemCancelled(
  instance: string,
  itemId: string,
  reason: string,
  dir?: string,
  runId?: string,
): void {
  emitSessionEvent({
    type: "item_cancelled",
    workflowInstance: instance,
    currentItemId: itemId,
    data: { reason },
    ...(runId ? { runId } : {}),
  }, dir);
}

function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const STALE_START_THRESHOLD_MS = 60_000;

export const INSTANCE_LABELS: Record<string, string> = {
  onboarding: "Onboarding",
  separations: "Kuali",
  "i9-check": "I-9 Check",
  "person-lookup": "Person Lookup",
  "process-eid": "Process EID",
  "kronos-reports": "Kronos",
  "work-study": "Work Study",
  "comp-update": "Comp Update",
  "salary-cost-transfer": "Salary Cost Transfer",
  "emergency-contact": "Emergency Contact",
  "sharepoint-download": "SharePoint Download",
  "crm-doc-download": "CRM Doc Download",
  "kronos-pay-rule": "Kronos Paycodes",
  "oath-signature": "Oath Signature",
  "oath-upload": "Oath Upload",
  onbase: "Import",
  ocr: "OCR",
  "i9-lookup": "I9 Lookup",
};

const LEGACY_INSTANCE_LABELS: Record<string, string> = {

  Separation: "separations",
};

export function workflowNameFromInstance(instance: string): string | null {
  const stripped = instance.replace(/\s+\d+$/, "").trim();
  if (Object.prototype.hasOwnProperty.call(INSTANCE_LABELS, stripped)) {
    return stripped;
  }
  for (const [wf, label] of Object.entries(INSTANCE_LABELS)) {
    if (label === stripped) return wf;
  }
  const legacy = LEGACY_INSTANCE_LABELS[stripped];
  return legacy ?? null;
}

export function generateInstanceName(
  workflowType: string,
  dir?: string,
  reservedNames?: ReadonlySet<string>,
): string {
  const label = INSTANCE_LABELS[workflowType] || workflowType;

  const events = readSessionEvents(dir);

  const startCount = new Map<string, number>();
  const endCount = new Map<string, number>();
  const now = Date.now();
  for (const e of events) {
    if (e.type === "workflow_start") {
      const ts = Date.parse(e.timestamp);
      const ageMs = Number.isFinite(ts) ? now - ts : 0;
      const stale = ageMs > STALE_START_THRESHOLD_MS && !isPidAlive(e.pid);
      if (stale) continue;
      startCount.set(e.workflowInstance, (startCount.get(e.workflowInstance) ?? 0) + 1);
    }
    if (e.type === "workflow_end") {
      endCount.set(e.workflowInstance, (endCount.get(e.workflowInstance) ?? 0) + 1);
    }
  }

  let n = 1;
  while (true) {
    const name = `${label} ${n}`;
    const s = startCount.get(name) ?? 0;
    const e = endCount.get(name) ?? 0;
    const free = s <= e && !reservedNames?.has(name);
    if (free) break;
    n++;
  }
  return `${label} ${n}`;
}

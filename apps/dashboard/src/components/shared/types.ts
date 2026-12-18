export type TypedValue =
  | { type: "string"; value: string }
  | { type: "number"; value: string }
  | { type: "boolean"; value: string }
  | { type: "date"; value: string }
  | { type: "null"; value: "" };

export interface TrackerEntry {
  workflow: string;
  timestamp: string;
  id: string;
  runId?: string;
  parentRunId?: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  step?: string;
  data?: Record<string, string>;
  typedData?: Record<string, TypedValue>;
  error?: string;
  startTimestamp?: string;
  firstLogTs?: string;
  lastLogTs?: string;
  lastLogMessage?: string;
  _hash?: string;
  runOrdinal?: number;
  stepDurations?: Record<string, number>;
  screenshotCount?: number;
}

export interface DaemonBrowserProcessInfo {
  browserProcessId: string;
  systemId: string;
  pid: number;
  status: string;
}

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
  currentRunId?: string | null;
  currentTaskId?: string | null;
  currentAttemptId?: string | null;
  phase: string;
  status: string;
  heartbeatAgeMs?: number | null;
  browserProcesses?: DaemonBrowserProcessInfo[];
  lockfileAlive?: boolean;
}

export interface ScreenshotListEntry {
  filename: string;
  ts: string;
  sizeBytes: number;
  step: string;
}

export interface SearchResultRow {
  workflow: string;
  id: string;
  runId: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  displayStatus: string;
  lastTs: string;
  date: string;
  summary: string;
}

export interface FailureRow {
  workflow: string;
  id: string;
  runId: string;
  title: string;
  traceId?: string;
  error: string;
  ts: string;
  date: string;
}

export interface EntriesEventPayloadFailureCounts {
  failureCounts?: Record<string, number>;
}

export function formatStepDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return "<1s";
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  if (totalSec < 3600) {
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return s ? `${m}m ${s}s` : `${m}m`;
  }
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

export interface LogEntry {
  workflow: string;
  itemId: string;
  runId?: string;
  level: "step" | "success" | "error" | "waiting" | "warn" | "debug";
  message: string;
  ts: string;
}

export interface RunInfo {
  runId: string;
  status: string;
  step?: string;
  timestamp: string;
  stepDurations?: Record<string, number>;
  firstLogTs?: string;
  lastLogTs?: string;
  runOrdinal?: number;
  data?: Record<string, unknown>;
  itemId?: string;
}

const NUMBER_FMT = new Intl.NumberFormat();
const DATE_FMT = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function formatTrackerValue(entry: TrackerEntry, key: string): string {
  const typed = entry.typedData?.[key];
  if (typed) {
    switch (typed.type) {
      case "string":
        return typed.value || "\u2014";
      case "number": {
        const n = Number(typed.value);
        return Number.isFinite(n) ? NUMBER_FMT.format(n) : typed.value;
      }
      case "boolean":
        return typed.value === "true" ? "Yes" : "No";
      case "date": {
        const d = new Date(typed.value);
        return isNaN(d.getTime()) ? typed.value : DATE_FMT.format(d);
      }
      case "null":
        return "\u2014";
    }
  }
  const fallback = entry.data?.[key];
  if (fallback === undefined || fallback === "") return "\u2014";
  return fallback;
}

export function isMonospaceKey(key: string): boolean {
  return /id$|number$|email|empl|wage|ssn|date|count$/i.test(key);
}

export type AuthState = "idle" | "authenticating" | "authed" | "duo_waiting" | "failed";

export type BrowserHealth = "healthy" | "unhealthy" | "refreshing" | "failed";

export interface BrowserState {
  browserId: string;
  system: string;
  authState: AuthState;
  health?: BrowserHealth;
  lastError?: string;
  url?: string;
  healthHistory?: Array<{ at: string; status: BrowserHealth; reason?: string }>;
  autoRecoveryPaused?: boolean;
}

export interface SessionInfo {
  sessionId: string;
  browsers: BrowserState[];
}

export interface WorkflowInstanceState {
  instance: string;
  workflow: string | null;
  startedAt?: string;
  active: boolean;
  pidAlive: boolean;
  pid?: number;
  crashedOnLaunch?: boolean;
  currentItemId: string | null;
  currentTraceId: string | null;
  itemInFlight: boolean;
  currentStep: string | null;
  finalStatus: "done" | "failed" | null;
  sessions: SessionInfo[];
  daemonPhase?: "idle" | "keepalive";
  recentDaemonLogs?: Array<{ ts: string; level: string; message: string }>;
  idleBySystem?: Record<string, { lastTouchAt: string; refreshing: boolean }>;
}

export interface DuoQueueEntry {
  position: number;
  requestId: string;
  system: string;
  instance: string;
  state: "waiting" | "active";
}

export interface SessionState {
  workflows: WorkflowInstanceState[];
  duoQueue: DuoQueueEntry[];
}

export type RunEventType =
  | "workflow_start" | "workflow_end"
  | "session_create" | "session_close"
  | "browser_launch" | "browser_close"
  | "auth_start" | "auth_complete" | "auth_failed"
  | "duo_request" | "duo_start" | "duo_complete" | "duo_timeout"
  | "item_start" | "item_complete"
  | "step_change"
  | "screenshot"
  | "idle_signal"
  | "daemon_phase";

export interface RunEvent {
  type: RunEventType;
  timestamp?: string;
  ts?: number;
  pid?: number;
  workflowInstance?: string;
  runId?: string;
  step?: string;
  system?: string;
  currentItemId?: string;
  currentStep?: string;
  finalStatus?: "done" | "failed";
  data?: Record<string, string>;
  screenshotKind?: "form" | "error" | "manual" | "step";
  screenshotLabel?: string;
  screenshotFileCount?: number;
}

export function resolveRunEventTimestamp(event: RunEvent): Date {
  if (event.timestamp) {
    const d = new Date(event.timestamp);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof event.ts === "number") return new Date(event.ts);
  return new Date(NaN);
}

const STEP_ABBREVIATIONS: Record<string, string> = {
  ucpath: "UCPath",
  kuali: "Kuali",
  kronos: "Kronos",
  crm: "CRM",
  sso: "SSO",
  ukg: "UKG",
  pdf: "PDF",
  i9: "I-9",
};

export function formatStepName(step: string): string {
  if (step === "ocr") return "OCR";
  if (step === "person-lookup") return "Person Lookup";
  return step
    .replace(/-/g, " ")
    .replace(/\b\w+/g, (w) => STEP_ABBREVIATIONS[w.toLowerCase()] || w.charAt(0).toUpperCase() + w.slice(1));
}

export interface PriorRunSummary {
  sessionId: string;
  runId: string;
  startedAt: string;
  terminalStep: string;
  status: string;
  ticketNumber?: string;
  pdfOriginalName: string;
}

export type LogCategory = "fill" | "navigate" | "extract" | "search" | "select" | "auth" | "download" | "success" | "error" | "waiting" | "step" | "debug";

export function getLogCategory(level: string, message: string): LogCategory {
  if (level === "debug") return "debug";
  if (level === "success") return "success";
  if (level === "error") return "error";
  if (level === "waiting") return "waiting";
  const msg = (message || "").toLowerCase();
  if (msg.includes("fill") || msg.includes("comp rate") || msg.includes("compensation")) return "fill";
  if (msg.includes("click") || msg.includes("navigat")) return "navigate";
  if (msg.includes("crm field") || msg.includes("extract") || msg.includes("matched label")) return "extract";
  if (msg.includes("search") || msg.includes("found") || msg.includes("result") || msg.includes("person search")) return "search";
  if (msg.includes("select") || msg.includes("dropdown") || msg.includes("template") || msg.includes("reason")) return "select";
  if (msg.includes("sso") || msg.includes("duo") || msg.includes("auth") || msg.includes("credential") || msg.includes("login")) return "auth";
  if (msg.includes("download") || msg.includes("pdf") || msg.includes("report")) return "download";
  return "step";
}

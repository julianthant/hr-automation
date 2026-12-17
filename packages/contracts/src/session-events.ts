export type SessionEventType =
  | "workflow_start" | "workflow_end"
  | "session_create" | "session_close"
  | "browser_launch" | "browser_close"
  | "browser_health"
  | "auth_start" | "auth_complete" | "auth_failed"
  | "duo_request" | "duo_start" | "duo_complete" | "duo_timeout"
  | "item_start" | "item_complete" | "item_cancelled"
  | "step_change"
  | "screenshot"
  | "idle_signal"
  | "daemon_phase"
  | "daemon_log";

export interface ScreenshotSessionEvent {
  type: "screenshot";
  runId: string;

  timestamp: string;

  ts: number;
  kind: "form" | "error" | "manual" | "step";
  label: string;
  step: string | null;
  files: Array<{ system: string; path: string }>;
}

export interface SessionEvent {
  type: SessionEventType;
  timestamp: string;
  pid: number;
  workflowInstance: string;
  sessionId?: string;
  browserId?: string;
  system?: string;
  currentItemId?: string;
  currentStep?: string;
  finalStatus?: "done" | "failed";
  duoRequestId?: string;
  data?: Record<string, string>;

  runId?: string;

  traceId?: string;

  chromiumPid?: number;
}

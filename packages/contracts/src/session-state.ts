export interface BrowserState {
  browserId: string;
  system: string;
  authState: "idle" | "authenticating" | "authed" | "duo_waiting" | "failed";
  health?: "healthy" | "unhealthy" | "refreshing" | "failed";
  lastError?: string;
  url?: string;
  healthHistory?: Array<{ at: string; status: NonNullable<BrowserState["health"]>; reason?: string }>;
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

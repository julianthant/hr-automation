import type { Page } from "playwright";
import type { CaptureFileOpts, RunOpts, SessionObserver, SystemConfig } from "./types.js";

export interface Session {
  readonly chromePids: Record<string, number>;
  forWorker(): Session;
  closeWorkerPages(): Promise<void>;
  close(): Promise<void>;
  reset(id: string): Promise<void>;
  healthCheck(id: string): Promise<boolean>;
  setIdleRefreshGuard(guard: () => boolean): void;
  page(id: string): Promise<Page>;
  pageAccess(): { seq: number; system: string | null };
  poisonPage(id: string, page: Page): void;
  captureAll(options: CaptureFileOpts): Promise<Array<{ system: string; path: string; bytes: number }>>;
  killChromeHard: (gracePeriodMs?: number) => Promise<number>;
  killChrome(): Promise<void>;
  hadBrowserDisconnect(): boolean;
  onBrowserDisconnect(handler: (systemId: string) => void): () => void;
  screenshotSystem(id: string): Promise<Buffer | null>;
  refreshSystem(id: string): Promise<boolean>;
  reopenSystem(id: string): Promise<boolean>;
  pauseAutoRecovery(id: string): void;
  resumeAutoRecovery(id: string): void;
  focusSystem(id: string): Promise<void>;
  probeSystemHealth(id: string): Promise<boolean>;
}

export type LaunchSession = (systems: SystemConfig[], options: {
  launchFn?: RunOpts["launchFn"];
  observer?: SessionObserver;
  abortSignal?: AbortSignal;
  screenshotDir?: string;
  onReady?: (session: Session) => void;
}) => Promise<Session>;

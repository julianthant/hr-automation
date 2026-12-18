import { existsSync, rmSync } from "node:fs";
import { e2eGateHoldPath, e2eGateFailPath } from "@hr-automation/tracker/paths";

const DEFAULT_POLL_MS = 150;

function resolveTrackerDir(trackerDir: string | undefined): string {
  return trackerDir ?? process.env.HRAUTO_TRACKER_DIR ?? ".tracker";
}

export function isGateHeld(opts: {
  workflow: string;
  step: string;
  trackerDir?: string;
}): boolean {
  const dir = resolveTrackerDir(opts.trackerDir);
  return (
    existsSync(e2eGateHoldPath(opts.workflow, undefined, dir)) ||
    existsSync(e2eGateHoldPath(opts.workflow, opts.step, dir))
  );
}

export class E2EScriptedFailError extends Error {
  constructor(workflow: string, step: string) {
    super(`[e2e-stubs] scripted fail gate fired for ${workflow} at step "${step}"`);
    this.name = "E2EScriptedFailError";
  }
}

export function consumeFailGate(opts: {
  workflow: string;
  step: string;
  trackerDir?: string;
}): boolean {
  const path = e2eGateFailPath(opts.workflow, opts.step, resolveTrackerDir(opts.trackerDir));
  if (!existsSync(path)) return false;
  try {
    rmSync(path, { force: true });
  } catch (ignored) { void ignored; }
  return true;
}

export function awaitGateRelease(opts: {
  workflow: string;
  step: string;
  trackerDir?: string;
  signal: AbortSignal;
  pollMs?: number;
}): Promise<void> {
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearInterval(timer);
      reject(opts.signal.reason instanceof Error ? opts.signal.reason : new Error("aborted"));
    };
    if (opts.signal.aborted) {
      reject(opts.signal.reason instanceof Error ? opts.signal.reason : new Error("aborted"));
      return;
    }
    const check = () => {
      if (!isGateHeld(opts)) {
        clearInterval(timer);
        opts.signal.removeEventListener("abort", abort);
        resolve();
      }
    };
    const timer = setInterval(check, pollMs);
    opts.signal.addEventListener("abort", abort, { once: true });
    check();
  });
}

export function waitWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
      },
      { once: true },
    );
  });
}

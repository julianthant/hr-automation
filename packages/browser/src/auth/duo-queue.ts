import type { Page } from "playwright";
import { setTimeout as sleep } from "node:timers/promises";
import { pollDuoApproval, type DuoPollOptions } from "./duo-poll.js";
import { finishDuoWebAuthn } from "./duo-webauthn.js";
import { emitSessionEvent, readSessionEvents, type SessionEvent } from "@hr-automation/tracker/session-events";
import { log } from "@hr-automation/tracker/log";

export interface DuoQueueOptions extends DuoPollOptions {
  system: string;
  instance: string;
}

export async function requestDuoApproval(
  page: Page,
  options: DuoQueueOptions,
): Promise<boolean> {
  const requestId = `${options.instance}-${options.system}-${Date.now()}`;

  log.step(`[Duo Queue] Enqueuing: ${options.system} for ${options.instance}`);
  emitSessionEvent({
    type: "duo_request",
    workflowInstance: options.instance,
    system: options.system,
    duoRequestId: requestId,
  });

  try {
    await waitForDuoTurn(requestId, options.instance, options.system, options.abortSignal);
  } catch (err) {
    await finishDuoWebAuthn(page);
    throw err;
  }

  log.step(`[Duo Queue] Active: ${options.system} for ${options.instance}`);
  emitSessionEvent({
    type: "duo_start",
    workflowInstance: options.instance,
    system: options.system,
    duoRequestId: requestId,
  });

  try {
    return await pollDuoApproval(page, {
      ...options,
      systemLabel: options.system,
      instance: options.instance,
    });
  } finally {
    log.step(`[Duo Queue] Complete: ${options.system} for ${options.instance}`);
    emitSessionEvent({
      type: "duo_complete",
      workflowInstance: options.instance,
      system: options.system,
      duoRequestId: requestId,
    });
  }
}

const DUO_QUEUE_POLL_MS = 500;

export const DUO_QUEUE_MAX_WAIT_MS = 300_000;

export const DUO_QUEUE_STALE_REQUEST_MS = 200_000;

function eventAgeMs(timestamp: string | undefined, now: number): number {
  if (!timestamp) return 0;
  const ts = Date.parse(timestamp);
  if (!Number.isFinite(ts)) return 0;
  return now - ts;
}

export interface DuoQueueTurnDeps {
  readEvents: () => SessionEvent[];
  emitTimeout: (e: { workflowInstance: string; system: string; duoRequestId: string }) => void;
  isAlive: (pid: number) => boolean;
  now: () => number;
  sleep: (ms: number, abortSignal?: AbortSignal) => Promise<void>;
}

const defaultDuoQueueTurnDeps: DuoQueueTurnDeps = {
  readEvents: () => readSessionEvents(),
  emitTimeout: (e) => emitSessionEvent({ type: "duo_timeout", ...e }),
  isAlive: isProcessAlive,
  now: () => Date.now(),
  sleep: (ms, abortSignal) => waitForDuoQueue(ms, abortSignal),
};

function firstPendingRequest(events: SessionEvent[]) {
  const duoEvents = events.filter(
    (e) => e.type === "duo_request" || e.type === "duo_complete" || e.type === "duo_timeout",
  );

  const resolved = new Set(
    duoEvents
      .filter((e) => e.type === "duo_complete" || e.type === "duo_timeout")
      .map((e) => e.duoRequestId),
  );

  return duoEvents
    .filter((e) => e.type === "duo_request" && !resolved.has(e.duoRequestId))
    .at(0);
}

export async function runDuoQueueTurn(
  requestId: string,
  abortSignal: AbortSignal | undefined,
  deps: DuoQueueTurnDeps = defaultDuoQueueTurnDeps,
): Promise<void> {
  let logged = false;
  const waitStartedAt = deps.now();
  while (true) {
    throwIfDuoQueueAborted(abortSignal);

    if (deps.now() - waitStartedAt >= DUO_QUEUE_MAX_WAIT_MS) {
      throw new Error(
        `[Duo Queue] Timed out after ${Math.round(DUO_QUEUE_MAX_WAIT_MS / 1000)}s waiting for a Duo turn — a worker ahead in the queue is stuck; failing fast so this run can retry.`,
      );
    }

    const firstUnresolved = firstPendingRequest(deps.readEvents());

    if (firstUnresolved?.duoRequestId === requestId) {
      return;
    }

    if (firstUnresolved && !deps.isAlive(firstUnresolved.pid)) {
      log.step(
        `[Duo Queue] Stale request detected (PID ${firstUnresolved.pid} dead) — advancing queue`,
      );
      deps.emitTimeout({
        workflowInstance: firstUnresolved.workflowInstance ?? "",
        system: firstUnresolved.system ?? "",
        duoRequestId: firstUnresolved.duoRequestId ?? "",
      });
      continue;
    }

    if (
      firstUnresolved &&
      eventAgeMs(firstUnresolved.timestamp, deps.now()) >= DUO_QUEUE_STALE_REQUEST_MS
    ) {
      log.step(
        `[Duo Queue] Stale request detected (PID ${firstUnresolved.pid} alive but request older than ${Math.round(DUO_QUEUE_STALE_REQUEST_MS / 1000)}s) — advancing queue`,
      );
      deps.emitTimeout({
        workflowInstance: firstUnresolved.workflowInstance ?? "",
        system: firstUnresolved.system ?? "",
        duoRequestId: firstUnresolved.duoRequestId ?? "",
      });
      continue;
    }

    if (!logged) {
      log.waiting(
        `[Duo Queue] Waiting — ${firstUnresolved?.system} (${firstUnresolved?.workflowInstance}) is using Duo`,
      );
      logged = true;
    }

    await deps.sleep(DUO_QUEUE_POLL_MS, abortSignal);
  }
}

async function waitForDuoTurn(
  requestId: string,
  _instance: string,
  _system: string,
  abortSignal?: AbortSignal,
): Promise<void> {
  await runDuoQueueTurn(requestId, abortSignal);
}

function duoQueueAbortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  if (typeof reason === "string" && reason) return new Error(reason);
  return new Error("Duo queue wait aborted");
}

function throwIfDuoQueueAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw duoQueueAbortReason(signal);
}

async function waitForDuoQueue(ms: number, abortSignal?: AbortSignal): Promise<void> {
  try {
    await sleep(ms, undefined, { signal: abortSignal });
  } catch (err) {
    if (abortSignal?.aborted) throw duoQueueAbortReason(abortSignal);
    throw err;
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

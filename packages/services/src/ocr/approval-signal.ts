import { existsSync, readFileSync } from "node:fs";
import { dateLocal, rowFilePath } from "@hr-automation/tracker/jsonl";

export interface ApprovalKey {
  workflow: string;
  sessionId: string;
  runId?: string;
}

export interface ApprovedPayload {
  records: unknown[];
  fannedOutItemIds?: readonly string[];
}

export interface SubscribeOpts {
  signal: AbortSignal;
  trackerDir?: string;
  pollMs?: number;
  initialPollMs?: number;
}

export class OcrDiscardedError extends Error {
  readonly discarded = true as const;
  constructor(public readonly reason: string) {
    super(`OCR discarded by operator: ${reason}`);
    this.name = "OcrDiscardedError";
  }
}

export class OcrApprovalCancelledError extends Error {
  readonly cancelled = true as const;
  constructor() {
    super("OCR approval wait cancelled");
    this.name = "OcrApprovalCancelledError";
  }
}

export class OcrApprovalFailedError extends Error {
  readonly failed = true as const;
  constructor(public readonly reason: string) {
    super(`OCR approval wait failed: ${reason}`);
    this.name = "OcrApprovalFailedError";
  }
}

interface Listener {
  resolve: (payload: ApprovedPayload) => void;
  reject: (err: Error) => void;
}

const listenersByKey = new Map<string, Set<Listener>>();

function keyOf(k: ApprovalKey): string {
  return `${k.workflow}\0${k.sessionId}\0${k.runId ?? ""}`;
}

function ensureBucket(key: string): Set<Listener> {
  let bucket = listenersByKey.get(key);
  if (!bucket) {
    bucket = new Set();
    listenersByKey.set(key, bucket);
  }
  return bucket;
}

function dropListener(key: string, listener: Listener): void {
  const bucket = listenersByKey.get(key);
  if (!bucket) return;
  bucket.delete(listener);
  if (bucket.size === 0) listenersByKey.delete(key);
}

function pollApproval(key: ApprovalKey, trackerDir: string, listener: Listener, retry: () => void) {
  const latest = readLatestOcrApprovalState(trackerDir, key.sessionId, key.runId);
  if (latest === null) {
    retry();
    return;
  }
  if (latest.kind === "approved") {
    listener.resolve(latest.payload);
    return;
  }
  if (latest.kind === "discarded") {
    listener.reject(new OcrDiscardedError(latest.reason));
    return;
  }
  listener.reject(new OcrApprovalFailedError(latest.reason));
}

export function subscribeToApproval(
  key: ApprovalKey,
  opts: SubscribeOpts,
): Promise<ApprovedPayload> {
  const k = keyOf(key);
  const trackerDir = opts.trackerDir ?? ".tracker";
  const pollMs = opts.pollMs ?? 10_000;
  const initialPollMs = opts.initialPollMs ?? 50;

  return new Promise<ApprovedPayload>((resolve, reject) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = (): void => {
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      opts.signal.removeEventListener("abort", onAbort);
      dropListener(k, listener);
    };

    const settle = (action: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      action();
    };
    const listener: Listener = {
      resolve: payload => settle(() => resolve(payload)),
      reject: error => settle(() => reject(error)),
    };
    const onAbort = () => listener.reject(new OcrApprovalCancelledError());

    if (opts.signal.aborted) {
      reject(new OcrApprovalCancelledError());
      return;
    }
    opts.signal.addEventListener("abort", onAbort, { once: true });
    ensureBucket(k).add(listener);

    const pollOnce = (): void => {
      if (settled) return;
      pollApproval(key, trackerDir, listener, scheduleNextPoll);
    };

    const scheduleNextPoll = (): void => {
      if (settled) return;
      pollTimer = setTimeout(pollOnce, pollMs);
      pollTimer.unref?.();
    };

    pollTimer = setTimeout(pollOnce, initialPollMs);
    pollTimer.unref?.();
  });
}

export function emitApproved(
  key: ApprovalKey,
  payload: ApprovedPayload,
  opts: { requireListener?: boolean } = {},
): void {
  const k = keyOf(key);
  const bucket = listenersByKey.get(k);
  if (!bucket || bucket.size === 0) {
    if (opts.requireListener) {
      throw new Error(
        `emitApproved: no subscriber registered for ${key.workflow}/${key.sessionId}`,
      );
    }
    return;
  }
  for (const listener of [...bucket]) {
    listener.resolve(payload);
  }
}

export function emitDiscarded(
  key: ApprovalKey,
  reason: string,
  opts: { requireListener?: boolean } = {},
): void {
  const k = keyOf(key);
  const bucket = listenersByKey.get(k);
  if (!bucket || bucket.size === 0) {
    if (opts.requireListener) {
      throw new Error(
        `emitDiscarded: no subscriber registered for ${key.workflow}/${key.sessionId}`,
      );
    }
    return;
  }
  for (const listener of [...bucket]) {
    listener.reject(new OcrDiscardedError(reason));
  }
}

export function _resetApprovalSignalRegistryForTests(): void {
  for (const bucket of listenersByKey.values()) {
    for (const listener of bucket) {
      try { listener.reject(new Error("registry reset")); } catch { continue }
    }
  }
  listenersByKey.clear();
}

interface JsonlLatestApprovalState {
  kind: "approved";
  payload: ApprovedPayload;
}
interface JsonlLatestDiscardState {
  kind: "discarded";
  reason: string;
}
interface JsonlLatestFailedState {
  kind: "failed";
  reason: string;
}
type JsonlLatestApproval =
  | JsonlLatestApprovalState
  | JsonlLatestDiscardState
  | JsonlLatestFailedState;

function readLatestOcrApprovalState(
  trackerDir: string,
  sessionId: string,
  runId?: string,
): JsonlLatestApproval | null {
  const today = dateLocal();
  const dates = [today, addDays(today, -1)];
  let latest: { ts: string; row: ApprovalRow } | null = null;
  for (const date of dates) {
    const path = rowFilePath("ocr", date, trackerDir);
    if (!existsSync(path)) continue;
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split("\n")) {
      if (!line) continue;
      let parsed: unknown;
      try { parsed = JSON.parse(line); } catch { continue; }
      const row = parsed as Partial<ApprovalRow> | null;
      if (!row || typeof row !== "object") continue;
      if (row.id !== sessionId) continue;
      if (runId !== undefined && row.runId !== runId) continue;
      if (typeof row.timestamp !== "string") continue;
      const kind = classifyApprovalRow(row);
      if (kind === null) continue;
      if (!latest || latest.ts < row.timestamp) {
        latest = { ts: row.timestamp, row: row };
      }
    }
  }
  if (!latest) return null;
  return interpretRow(latest.row);
}

interface ApprovalRow {
  id?: string;
  runId?: string;
  timestamp?: string;
  status?: string;
  step?: string;
  data?: Record<string, unknown>;
  error?: string;
}

function classifyApprovalRow(row: Partial<ApprovalRow>): JsonlLatestApproval["kind"] | null {
  if (row.status === "done" && row.step === "approved") return "approved";
  if (row.status === "failed" && row.step === "discarded") return "discarded";
  if (row.status === "failed") return "failed";
  return null;
}

function interpretRow(row: ApprovalRow): JsonlLatestApproval {
  if (row.status === "failed" && row.step === "discarded") {
    return { kind: "discarded", reason: row.error ?? "operator discarded OCR prep" };
  }
  if (row.status === "failed") {
    return {
      kind: "failed",
      reason: row.error ?? (row.step ? `OCR prep failed at ${row.step}` : "OCR prep failed"),
    };
  }
  const data = row.data ?? {};
  const records = parseRecordsField(data.records);
  const fannedOutItemIds = parseStringArrayField(data.fannedOutItemIds);
  return {
    kind: "approved",
    payload: { records, ...(fannedOutItemIds ? { fannedOutItemIds } : {}) },
  };
}

function parseRecordsField(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseStringArrayField(value: unknown): string[] | undefined {
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
    return value;
  }
  if (typeof value !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((v): v is string => typeof v === "string")
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

function addDays(date: string, delta: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1, (d ?? 1) + delta);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

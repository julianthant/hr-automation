import { finalize, type PageOutcome } from "./page-results.js";
import path from "node:path";
import type { ZodType } from "zod/v4";
import { DEFAULT_CACHE_DIR } from "@hr-automation/tracker/paths";
import { log } from "@hr-automation/tracker/log";
import { buildVisionPool, summarizePool, type PoolKey } from "./per-page-pool.js";
import { errorToRateLimitInfo, type RateLimitKind } from "./rate-limit-headers.js";
import { type Candidate, getUsageTracker, type UsageTracker } from "./usage-tracker.js";

export interface PerPageOcrRequest<T> {
  pagesAsImages: string[];
  pageNumbers?: number[];
  pageImagesDir: string;
  prompt: string;
  schema: ZodType<T>;
  pool?: PoolKey[];
  cacheDir?: string;
  candidateFilter?: (c: Candidate) => boolean;
  signal?: AbortSignal;
}

export interface PerPageOcrResult<T> {
  records: Array<T & { sourcePage: number }>;
  pages: Array<{
    page: number;
    success: boolean;
    error?: string;
    poolKeyId?: string;
    attemptedKeys?: string[];
    attempts?: number;
  }>;
  poolSummary: string;
}

type CallSinglePageFn = (args: {
  imagePath: string;
  prompt: string;
  pageNum: number;
}) => Promise<{ json: unknown; poolKeyId: string }>;

let _callSinglePageForTests: CallSinglePageFn | undefined;

export function __setPerPageCallForTests(fn: CallSinglePageFn | undefined): void {
  _callSinglePageForTests = fn;
}

function maxWaitMs(): number {
  const env = Number.parseInt(process.env.OCR_PAGE_MAX_WAIT_MS ?? "", 10);
  return Number.isFinite(env) && env >= 0 ? env : 120_000;
}
function tier1PatienceMs(): number {
  const env = Number.parseInt(process.env.OCR_TIER1_PATIENCE_MS ?? "", 10);
  return Number.isFinite(env) && env >= 0 ? env : 90_000;
}
const MAX_SINGLE_WAIT_MS = 15_000;

function providerAttemptTimeoutMs(): number {
  const env = Number.parseInt(process.env.OCR_PROVIDER_ATTEMPT_TIMEOUT_MS ?? "", 10);
  return Number.isFinite(env) && env > 0 ? env : 60_000;
}

function comboId(provider: string, keyIndex: number, model: string): string {
  return `${provider}-${keyIndex}:${model}`;
}

function buildCandidates(pool: PoolKey[]): Candidate[] {
  return pool.flatMap((k) =>
    k.models.map((m) => ({
      provider: k.providerId,
      keyValue: k.rotationKey,
      keyIndex: k.keyIndex,
      model: m.id,
      limit: m.limit,
      priority: k.priority,
      tier: m.tier,
    })),
  );
}

const sleepAbortError = (signal?: AbortSignal): Error => {
  const reason: unknown = signal?.reason;
  return reason instanceof Error ? reason : new DOMException("OCR pacing aborted", "AbortError");
};

const sleep = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(sleepAbortError(signal));
    return;
  }
  const onAbort = (): void => {
    clearTimeout(timer);
    reject(sleepAbortError(signal));
  };
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    resolve();
  }, ms);
  signal?.addEventListener("abort", onAbort, { once: true });
});

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) signal.throwIfAborted();
}

export async function runOcrPerPage<T>(req: PerPageOcrRequest<T>): Promise<PerPageOcrResult<T>> {
  throwIfAborted(req.signal);
  const pool = req.pool ?? buildVisionPool();
  const poolSummary = summarizePool(pool);
  if (pool.length === 0 && !_callSinglePageForTests) {
    throw new Error(
      "runOcrPerPage: no vision API keys configured (set GEMINI_API_KEY*, GROQ_API_KEY*, MISTRAL_API_KEY*, OPEN_ROUTER_API_KEY*, or SAMBANOVA_API_KEY*)",
    );
  }

  const concurrencyEnv = Number.parseInt(process.env.OCR_PAGE_CONCURRENCY ?? "", 10);
  const fallbackConcurrency = pool.length > 0 ? pool.length : 4;
  const concurrency = Math.max(
    1,
    Number.isFinite(concurrencyEnv) && concurrencyEnv > 0
      ? Math.min(concurrencyEnv, Math.max(fallbackConcurrency, 1))
      : fallbackConcurrency,
  );

  const usingTestFn = Boolean(_callSinglePageForTests);
  const tracker = usingTestFn ? null : getUsageTracker(req.cacheDir ?? DEFAULT_CACHE_DIR);
  const candidates = (usingTestFn ? [] : buildCandidates(pool)).filter(
    req.candidateFilter ?? (() => true),
  );
  const poolByKey = new Map(pool.map((k) => [`${k.providerId}-${k.keyIndex}`, k]));

  const tasks = req.pagesAsImages.map((filename, idx) => ({
    slot: idx,
    pageNum: req.pageNumbers?.[idx] ?? idx + 1,
    imagePath: path.join(req.pageImagesDir, filename),
  }));
  const results: PageOutcome[] = new Array<PageOutcome>(tasks.length);

  const limit = makeLimiter(concurrency);
  try {
    await Promise.all(
      tasks.map((t) =>
        limit(async () => {
          results[t.slot] = tracker
            ? await ocrPageViaPool(t.pageNum, t.imagePath, req.prompt, candidates, poolByKey, tracker, req.signal)
            : await ocrPageViaTestFn(t.pageNum, t.imagePath, req.prompt, pool, req.signal);
        }),
      ),
    );
  } finally {
    tracker?.flush();
  }

  return finalize(results, req.schema, poolSummary);
}

async function ocrPageViaTestFn(
  pageNum: number,
  imagePath: string,
  prompt: string,
  pool: PoolKey[],
  signal?: AbortSignal,
): Promise<PageOutcome> {
  const assignedId = pool.length > 0 ? pool[(pageNum - 1) % pool.length].id : undefined;
  try {
    throwIfAborted(signal);
    const { json, poolKeyId } = await _callSinglePageForTests!({ imagePath, prompt, pageNum });
    return {
      page: pageNum,
      success: true,
      poolKeyId,
      attemptedKeys: [poolKeyId],
      attempts: 1,
      rawRecords: Array.isArray(json) ? (json as unknown[]) : [json],
    };
  } catch (err) {
    throwIfAborted(signal);
    const msg = err instanceof Error ? err.message : String(err);
    log.warn(`runOcrPerPage page ${pageNum} failed: ${msg}`);
    return {
      page: pageNum,
      success: false,
      error: msg,
      poolKeyId: assignedId,
      attemptedKeys: assignedId ? [assignedId] : [],
      attempts: 1,
    };
  }
}

const RETRY_REASON_LABEL: Record<RateLimitKind, string> = {
  "rate-limit": "rate-limited",
  "quota-exhausted": "quota exhausted",
  auth: "auth failed",
  transient: "transient error",
  permanent: "permanent error",
};

interface PageAttempt {
  pageNum: number;
  imagePath: string;
  prompt: string;
  tracker: UsageTracker;
  signal?: AbortSignal;
}

async function requestPage(
  request: PageAttempt, key: PoolKey, token: import("./usage-tracker.js").ReservedToken,
  tier: number, attempts: number, retryReason: string | undefined,
) {
  const { signal, pageNum, imagePath, prompt, tracker } = request;
  const attemptSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(providerAttemptTimeoutMs())])
    : AbortSignal.timeout(providerAttemptTimeoutMs());
  try {
    const outcome = await key.callOcr(imagePath, prompt, token.model, attemptSignal, {
      page: pageNum,
      keyId: key.id,
      tier,
      attempt: attempts,
      retryReason,
    });
    tracker.commit(token, outcome.promptTokens);
    const arr = Array.isArray(outcome.json) ? (outcome.json as unknown[]) : [outcome.json];
    return { success: true, rawRecords: arr } as const;
  } catch (err) {
    throwIfAborted(signal);
    const info = attemptSignal.aborted
      ? ({ kind: "transient", retryAfterMs: 0 } as const)
      : errorToRateLimitInfo(token.provider, err);
    const reason = `${key.id} ${attemptSignal.aborted ? "timed out" : RETRY_REASON_LABEL[info.kind]}`;
    tracker.penalize(token, info);
    return { success: false, error: err, reason } as const;
  }
}

async function ocrPageViaPool(
  pageNum: number,
  imagePath: string,
  prompt: string,
  candidates: Candidate[],
  poolByKey: Map<string, PoolKey>,
  tracker: UsageTracker,
  signal?: AbortSignal,
): Promise<PageOutcome> {
  const tried = new Set<string>();
  let remaining = [...candidates];
  let attempts = 0;
  let waited = 0;
  let lastError: unknown;
  let lastPoolKeyId: string | undefined;
  let retryReason: string | undefined;
  const budget = maxWaitMs();
  const patience = tier1PatienceMs();

  const request = { pageNum, imagePath, prompt, tracker, signal };
  while (remaining.length > 0) {
    throwIfAborted(signal);
    const res = tracker.reserve(remaining, Date.now(), {
      preferTier1WaitMs: Math.max(0, Math.min(patience, budget) - waited),
    });
    if (res.kind === "exhausted") {
      lastError = lastError ?? new Error("all vision keys exhausted (rate-limited, quota-out, or dead)");
      break;
    }
    if (res.kind === "wait") {
      const w = Math.min(res.waitMs, MAX_SINGLE_WAIT_MS);
      if (waited + w > budget) {
        lastError = lastError ?? new Error(`rate-limited on every key; waited ${waited}ms (budget ${budget}ms)`);
        break;
      }
      waited += w;
      await sleep(w, signal);
      continue;
    }

    const { token } = res;
    const combo = comboId(token.provider, token.keyIndex, token.model);
    tried.add(combo);
    const cand = remaining.find((c) => comboId(c.provider, c.keyIndex, c.model) === combo);
    remaining = remaining.filter((c) => comboId(c.provider, c.keyIndex, c.model) !== combo);
    const key = poolByKey.get(`${token.provider}-${token.keyIndex}`);
    if (!key) continue;
    lastPoolKeyId = key.id;
    attempts += 1;
    const result = await requestPage(request, key, token, cand?.tier ?? 1, attempts, retryReason);
    if (result.success) {
      return { page: pageNum, success: true, poolKeyId: combo, attemptedKeys: [...tried], attempts, rawRecords: result.rawRecords };
    }
    lastError = result.error;
    retryReason = result.reason;
  }
  return pageFailure(pageNum, attempts, lastError, tried, lastPoolKeyId);
}

function pageFailure(pageNum: number, attempts: number, lastError: unknown, tried: Set<string>, lastPoolKeyId?: string) {
  const errMsg = lastError instanceof Error ? lastError.message : String(lastError);
  log.warn(`runOcrPerPage page ${pageNum} failed after ${attempts} attempt(s): ${errMsg}`);
  return {
    page: pageNum,
    success: false,
    error: errMsg,
    poolKeyId: lastPoolKeyId,
    attemptedKeys: [...tried],
    attempts,
  };
}

function makeLimiter(n: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const run = (): void => {
      active += 1;
      fn().then(
        (val) => {
          active -= 1;
          queue.shift()?.();
          resolve(val);
        },
        (err) => {
          active -= 1;
          queue.shift()?.();
          reject(err);
        },
      );
    };
    if (active < n) run();
    else queue.push(run);
    return promise;
  };
}

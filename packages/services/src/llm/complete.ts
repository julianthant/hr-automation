import type { ZodType } from "zod/v4";
import { DEFAULT_CACHE_DIR } from "@hr-automation/tracker/paths";
import { log } from "@hr-automation/tracker/log";
import { parseJsonLoose } from "../ocr/env-keys.js";
import { errorToRateLimitInfo } from "../ocr/rate-limit-headers.js";
import { type Candidate, getUsageTracker } from "../ocr/usage-tracker.js";
import { buildTextPool, summarizeTextPool, type TextPoolKey } from "./text-pool.js";

const DEFAULT_MAX_WAIT_MS = 20_000;
const MAX_SINGLE_WAIT_MS = 15_000;

export interface CompleteOptions {
  prompt: string;
  json?: boolean;
  estTokens?: number;
  cacheDir?: string;
  maxWaitMs?: number;
  candidateFilter?: (c: Candidate) => boolean;
  pool?: TextPoolKey[];
  logTag?: string;
}

export interface CompleteResult {
  text: string;
  provider: string;
  model: string;
  keyIndex: number;
  attempts: number;
  attemptedKeys: string[];
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function comboId(provider: string, keyIndex: number, model: string): string {
  return `${provider}-${keyIndex}:${model}`;
}

function estimateTokens(prompt: string): number {
  return Math.max(256, Math.ceil(prompt.length / 4) + 800);
}

function buildCandidates(pool: TextPoolKey[], estTokens: number): Candidate[] {
  return pool.flatMap((k) =>
    k.models.map((m) => ({
      provider: k.providerId,
      keyValue: k.rotationKey,
      keyIndex: k.keyIndex,
      model: m.id,
      limit: { ...m.limit, imgTokens: estTokens },
      priority: k.priority,
      tier: m.tier,
    })),
  );
}

export async function completeText(opts: CompleteOptions): Promise<CompleteResult | null> {
  const pool = opts.pool ?? buildTextPool();
  const tag = opts.logTag ? `[llm/${opts.logTag}]` : "[llm]";
  if (pool.length === 0) {
    log.warn(`${tag} no LLM API keys configured — skipping (set GEMINI_API_KEY*, GROQ_API_KEY*, …)`);
    return null;
  }

  const json = opts.json ?? true;
  const estTokens = opts.estTokens ?? estimateTokens(opts.prompt);
  const budget = Math.max(0, opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS);
  const tracker = getUsageTracker(opts.cacheDir ?? DEFAULT_CACHE_DIR);
  const candidates = buildCandidates(pool, estTokens).filter(opts.candidateFilter ?? (() => true));
  const poolByKey = new Map(pool.map((k) => [`${k.providerId}-${k.keyIndex}`, k]));
  return tryCandidates({ opts, candidates, pool, poolByKey, tracker, json, budget, tag });
}

type PoolRequest = {
  opts: CompleteOptions; candidates: Candidate[]; pool: TextPoolKey[]; poolByKey: Map<string, TextPoolKey>;
  tracker: ReturnType<typeof getUsageTracker>; json: boolean; budget: number; tag: string;
};

async function tryCandidates({ opts, candidates, pool, poolByKey, tracker, json, budget, tag }: PoolRequest): Promise<CompleteResult | null> {
  const tried = new Set<string>();
  let remaining = [...candidates];
  let attempts = 0;
  let waited = 0;
  let lastError: unknown;

  try {
    while (remaining.length > 0) {
      const res = tracker.reserve(remaining);
      if (res.kind === "exhausted") {
        lastError = lastError ?? new Error("all LLM keys exhausted (rate-limited, quota-out, or dead)");
        break;
      }
      if (res.kind === "wait") {
        const w = Math.min(res.waitMs, MAX_SINGLE_WAIT_MS);
        if (waited + w > budget) {
          lastError = lastError ?? new Error(`rate-limited on every key; waited ${waited}ms (budget ${budget}ms)`);
          break;
        }
        waited += w;
        await sleep(w);
        continue;
      }

      const { token } = res;
      const combo = comboId(token.provider, token.keyIndex, token.model);
      tried.add(combo);
      remaining = remaining.filter((c) => comboId(c.provider, c.keyIndex, c.model) !== combo);
      const key = poolByKey.get(`${token.provider}-${token.keyIndex}`);
      if (!key) continue;
      attempts += 1;
      try {
        const outcome = await key.callText(opts.prompt, token.model, { json });
        tracker.commit(token, outcome.promptTokens);
        log.step(`${tag} ${combo} → ${outcome.text.length}c (attempt ${attempts})`);
        return { text: outcome.text, provider: token.provider, model: token.model,
          keyIndex: token.keyIndex, attempts, attemptedKeys: [...tried] };
      } catch (err) {
        lastError = err;
        tracker.penalize(token, errorToRateLimitInfo(token.provider, err));
      }
    }
  } finally {
    tracker.flush();
  }

  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  log.warn(`${tag} failed after ${attempts} attempt(s) [pool ${summarizeTextPool(pool)}]: ${msg}`);
  return null;
}

export async function completeJson<T>(
  opts: CompleteOptions & { schema: ZodType<T> },
): Promise<T | null> {
  const result = await completeText({ ...opts, json: opts.json ?? true });
  if (!result) return null;
  const tag = opts.logTag ? `[llm/${opts.logTag}]` : "[llm]";

  let parsed: unknown;
  try {
    parsed = parseJsonLoose(result.text);
  } catch {
    log.warn(`${tag} ${result.provider}-${result.keyIndex}:${result.model} returned non-JSON: ${result.text.slice(0, 200).replace(/\n/g, " ")}`);
    return null;
  }

  const validated = opts.schema.safeParse(parsed);
  if (!validated.success) {
    const reason = validated.error.issues
      .slice(0, 2)
      .map((i) => `${i.path.length > 0 ? i.path.join(".") + ": " : ""}${i.message}`)
      .join("; ");
    log.warn(`${tag} schema validation failed: ${reason}`);
    return null;
  }
  return validated.data;
}

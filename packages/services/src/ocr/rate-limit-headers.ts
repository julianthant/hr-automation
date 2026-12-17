import type { VisionProviderId } from "./provider-limits.js";

export type RateLimitKind = "rate-limit" | "quota-exhausted" | "auth" | "transient" | "permanent";

export interface RateLimitInfo {
  kind: RateLimitKind;
  retryAfterMs?: number;
}

export type HeaderBag = Headers | Record<string, string> | undefined;

function headerGet(headers: HeaderBag, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name) ?? undefined;
  }
  const rec = headers as Record<string, string>;
  const hit = Object.keys(rec).find((k) => k.toLowerCase() === name.toLowerCase());
  return hit ? rec[hit] : undefined;
}

export function parseRetryAfter(value: string | undefined, nowMs: number): number | undefined {
  if (!value) return undefined;
  const secs = Number(value.trim());
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const when = Date.parse(value);
  return Number.isFinite(when) ? Math.max(0, when - nowMs) : undefined;
}

export function parseGoDuration(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const s = value.trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const re = /(\d+(?:\.\d+)?)(ms|s|m|h)/g;
  let total = 0;
  let matched = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    matched = true;
    const n = Number(m[1]);
    total += m[2] === "ms" ? n : m[2] === "s" ? n * 1000 : m[2] === "m" ? n * 60_000 : n * 3_600_000;
  }
  return matched ? Math.round(total) : undefined;
}

function parseEpochReset(value: string | undefined, nowMs: number): number | undefined {
  if (!value) return undefined;
  const n = Number(value.trim());
  if (!Number.isFinite(n)) return undefined;
  if (n > 1e12) return Math.max(0, n - nowMs);
  if (n > 1e9) return Math.max(0, n * 1000 - nowMs);
  return Math.max(0, n * 1000);
}

function classifyGemini(status: number, bodyText: string): RateLimitInfo {
  if (status === 401 || status === 403) {
    if (/quota|exhaust|RESOURCE_EXHAUSTED/i.test(bodyText)) return { kind: "quota-exhausted" };
    return { kind: "auth" };
  }
  if (status === 500 || status === 503 || status === 504) return { kind: "transient" };
  if (status === 429) {
    let retryAfterMs: number | undefined;
    let daily = /daily|per\s*day|generate_content_(?:free_tier_)?requests.*day/i.test(bodyText);
    try {
      const parsed = JSON.parse(bodyText) as {
        error?: { details?: Array<Record<string, unknown>>; message?: string };
      };
      const details = parsed.error?.details ?? [];
      const str = (v: unknown): string => (typeof v === "string" ? v : "");
      for (const d of details) {
        const type = str(d["@type"]);
        if (type.endsWith("RetryInfo")) retryAfterMs = parseGoDuration(str(d.retryDelay));
        const meta = (d.metadata ?? {}) as Record<string, unknown>;
        const metric = str(meta.quota_metric);
        const reason = str(d.reason);
        if (/daily/i.test(metric) || reason === "QUOTA_EXHAUSTED") daily = true;
      }
    } catch {
      return quotaResponse(daily, retryAfterMs);
    }
    return quotaResponse(daily, retryAfterMs);
  }
  return { kind: "permanent" };
}

function quotaResponse(daily: boolean, retryAfterMs: number | undefined): RateLimitInfo {
  if (retryAfterMs != null && retryAfterMs > 5 * 60_000) daily = true;
  return { kind: daily ? "quota-exhausted" : "rate-limit", retryAfterMs };
}

function classifyOpenAICompat(
  status: number,
  headers: HeaderBag,
  bodyText: string,
  nowMs: number,
): RateLimitInfo {
  if (status === 401 || status === 403) return { kind: "auth" };
  if (status === 402) return { kind: "quota-exhausted" };
  if (status === 408 || status === 500 || status === 502 || status === 503 || status === 504) {
    return { kind: "transient" };
  }
  if (status === 429) {
    const retryAfter =
      parseRetryAfter(headerGet(headers, "retry-after"), nowMs) ??
      parseEpochReset(headerGet(headers, "x-ratelimit-reset"), nowMs) ??
      parseGoDuration(headerGet(headers, "x-ratelimit-reset-tokens")) ??
      parseGoDuration(headerGet(headers, "x-ratelimit-reset-requests"));
    const daily = /limit_rpd|per\s*day|daily|quota/i.test(bodyText);
    return { kind: daily ? "quota-exhausted" : "rate-limit", retryAfterMs: retryAfter };
  }
  return { kind: "permanent" };
}

export interface RawResponseMeta {
  status: number;
  headers?: HeaderBag;
  body?: string;
}

export class OcrHttpError extends Error {
  override name = "OcrHttpError";
  constructor(
    public provider: VisionProviderId,
    public status: number,
    public headers: HeaderBag,
    public body: string,
  ) {
    super(`${provider} OCR HTTP ${status}: ${body.slice(0, 200).replace(/\s+/g, " ")}`);
  }
}

export function errorToRateLimitInfo(
  provider: VisionProviderId,
  err: unknown,
  nowMs = Date.now(),
): RateLimitInfo {
  if (err instanceof OcrHttpError) {
    return classifyResponse(provider, { status: err.status, headers: err.headers, body: err.body }, nowMs);
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/401|unauthor|invalid\s*api\s*key/i.test(msg)) return { kind: "auth" };
  if (/quota|exhaust/i.test(msg)) return { kind: "quota-exhausted" };
  if (/429|rate.?limit|too many requests/i.test(msg)) return { kind: "rate-limit" };
  if (/ECONNRESET|ETIMEDOUT|ENOTFOUND|abort|network|socket|timeout|5\d\d/i.test(msg)) return { kind: "transient" };
  return { kind: "permanent" };
}

export function classifyResponse(
  provider: VisionProviderId,
  meta: RawResponseMeta,
  nowMs: number,
): RateLimitInfo {
  const body = meta.body ?? "";
  if (provider === "gemini") return classifyGemini(meta.status, body);
  return classifyOpenAICompat(meta.status, meta.headers, body, nowMs);
}

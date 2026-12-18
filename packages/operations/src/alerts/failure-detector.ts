import type { TrackerEntry } from "@hr-automation/tracker/jsonl";

export interface DetectOptions {
  thresholdN?: number;
  windowMs?: number;
  cooldownMs?: number;
  cooldownState?: Map<string, number>;
  now?: () => number;
}

export interface FailurePattern {
  workflow: string;
  error: string;
  count: number;
  firstTs: string;
  lastTs: string;
}

export function detectFailurePattern(
  entries: readonly TrackerEntry[],
  opts: DetectOptions = {},
): FailurePattern[] {
  const thresholdN = opts.thresholdN ?? 3;
  const windowMs = opts.windowMs ?? 10 * 60_000;
  const cooldownMs = opts.cooldownMs ?? 60 * 60_000;
  const cooldown = opts.cooldownState;
  const nowFn = opts.now ?? (() => Date.now());
  const now = nowFn();
  const windowStart = now - windowMs;

  const buckets = new Map<string, TrackerEntry[]>();
  for (const e of entries) {
    if (e.status !== "failed") continue;
    if (!e.error) continue;
    const key = `${e.workflow}:${e.error}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(e);
    else buckets.set(key, [e]);
  }

  const out: FailurePattern[] = [];
  for (const [key, bucket] of buckets) {
    const inWindow = bucket.filter((e) => {
      const ts = Date.parse(e.timestamp);
      return Number.isFinite(ts) && ts >= windowStart && ts <= now;
    });
    if (inWindow.length < thresholdN) continue;

    if (cooldown) {
      const last = cooldown.get(key);
      if (last !== undefined && now - last < cooldownMs) continue;
    }

    inWindow.sort((a, b) =>
      a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0,
    );
    const { workflow, error } = inWindow[0];

    out.push({
      workflow,
      error: error!,
      count: inWindow.length,
      firstTs: inWindow[0].timestamp,
      lastTs: inWindow[inWindow.length - 1].timestamp,
    });

    if (cooldown) cooldown.set(key, now);
  }

  return out;
}

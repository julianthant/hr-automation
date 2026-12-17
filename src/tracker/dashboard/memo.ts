export type TtlMemoized<TArgs extends unknown[], TResult> =
  ((...args: TArgs) => TResult) & { reset: () => void };

const TTL_MEMO_MAX_ENTRIES = 16;

export function ttlMemoize<TArgs extends unknown[], TResult>(
  ttlMs: number,
  keyFn: (...args: TArgs) => string,
  fn: (...args: TArgs) => TResult,
): TtlMemoized<TArgs, TResult> {
  const cache = new Map<string, { computedAt: number; value: TResult }>();

  let expiry: ReturnType<typeof setTimeout> | undefined;

  function scheduleExpiry(ms: number) {
    expiry = setTimeout(expire, ms);
    expiry.unref?.();
  }

  function expire() {
    expiry = undefined;
    const now = Date.now();
    let wait = Infinity;
    for (const [key, entry] of cache) {
      const remaining = entry.computedAt + ttlMs - now;
      if (remaining <= 0) cache.delete(key);
      else wait = Math.min(wait, remaining);
    }
    if (wait < Infinity) scheduleExpiry(wait);
  }

  const memoized = ((...args: TArgs) => {
    const key = keyFn(...args);
    const now = Date.now();
    const entry = cache.get(key);
    if (entry && now - entry.computedAt < ttlMs) {

      cache.delete(key);
      cache.set(key, entry);
      return entry.value;
    }
    const value = fn(...args);
    if (ttlMs <= 0) return value;
    if (!expiry) scheduleExpiry(ttlMs);

    cache.delete(key);
    cache.set(key, { computedAt: now, value });

    if (cache.size > TTL_MEMO_MAX_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    return value;
  }) as TtlMemoized<TArgs, TResult>;

  memoized.reset = () => {
    clearTimeout(expiry);
    expiry = undefined;
    cache.clear();
  };
  return memoized;
}

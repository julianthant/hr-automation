import { useEffect, useSyncExternalStore } from "react";

/**
 * Shared factories for the dashboard's module-level resource hooks.
 *
 * Every dashboard data hook that polls a singleton endpoint (or shares one
 * fetch across N components) used to hand-roll the same machinery: a module
 * cache, a subscriber `Set`, an inflight guard, and an `import.meta.hot`
 * dispose. That boilerplate was copy-pasted across `useDaemons`,
 * `useQueueDepth`, `useNow`, `useRosters`, and `useFormTypes` — drifting
 * subtly between them. These two factories centralise it:
 *
 *   - `createPolledResource` — interval-polled singleton (daemons, queue depth,
 *     the shared clock, gated SharePoint status). Keeps one timer alive while
 *     ≥1 subscriber is mounted (and, when gated, enabled).
 *   - `createCachedResource` — fetch-once-with-refresh singleton (rosters, form
 *     types). `null` cache means "never fetched"; `refresh()` forces a refetch;
 *     `prefetch()` warms it eagerly; `peek()` reads it synchronously.
 *
 * Why a singleton, not per-component state: Chrome caps HTTP/1.1 at 6
 * connections per origin, and the dashboard already runs ~6 long-lived SSE
 * streams. N independent component polls pile up behind those streams and
 * manifest as a refresh hang with hundreds of pending requests. One shared
 * poll per resource stays well within budget.
 */

type Listener = () => void;
type Subscribe = (notify: Listener) => () => void;

export interface PolledResource<T> {
  subscribe: Subscribe;
  observe: Subscribe;
  dispose: () => void;
  useResource: (enabled?: boolean) => T;
  /** Force an immediate fetch outside the interval cadence. */
  refresh: () => void;
  /** Read the current cached value synchronously (no subscription). */
  peek: () => T;
}

export interface PolledResourceConfig<T> {
  /** One-shot fetch of the current value. Errors are swallowed (last value retained). */
  fetcher: (signal: AbortSignal) => Promise<T> | T;
  /** Poll cadence in milliseconds. */
  intervalMs: number;
  /** Pause display-only updates while hidden and refresh immediately on return. */
  visibleOnly?: boolean;
  /** Seed value served before the first fetch resolves. */
  initial: T;
  /**
   * Optional shallow/identity comparator. When it returns true the new value is
   * dropped (subscribers are NOT notified), so an unchanged payload doesn't
   * re-render every tick. Defaults to `Object.is`.
   */
  equals?: (a: T, b: T) => boolean;
  /**
   * When true, the resource resets its cache to `initial` and stops polling once
   * no ENABLED subscriber remains. Used by gated resources (SharePoint status)
   * that should go quiet when their modal closes. Defaults to false (the poll
   * runs whenever any subscriber is mounted).
   */
  resetWhenIdle?: boolean;
}

/**
 * Build an interval-polled singleton resource. One timer + one inflight fetch
 * are shared across every subscriber; the timer runs while ≥1 enabled
 * subscriber is mounted.
 */
export function createPolledResource<T>(config: PolledResourceConfig<T>): PolledResource<T> {
  const equals = config.equals ?? Object.is;
  const listeners = new Set<Listener>();
  const enabled = new Set<Listener>();
  let cache = config.initial;
  let interval: ReturnType<typeof setInterval> | undefined;
  let pending: AbortController | undefined;
  let disposed = false;

  function publish(next: T) {
    if (equals(cache, next)) return;
    cache = next;
    for (const notify of listeners) notify();
  }

  async function poll() {
    if (pending || disposed) return;
    const request = new AbortController();
    pending = request;
    try {
      const next = await config.fetcher(request.signal);
      if (!request.signal.aborted) publish(next);
    } catch {
      // best-effort — leave the previous value in place on transient errors.
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  function pause() {
    clearInterval(interval);
    interval = undefined;
    pending?.abort();
    pending = undefined;
  }

  function syncVisibility() {
    if (config.visibleOnly && document.hidden) return pause();
    if (interval !== undefined || !enabled.size) return;
    interval = setInterval(() => void poll(), config.intervalMs);
    void poll();
  }

  function stopPolling() {
    if (config.visibleOnly) document.removeEventListener("visibilitychange", syncVisibility);
    pause();
  }

  function observe(notify: Listener) {
    listeners.add(notify);
    return () => { listeners.delete(notify); };
  }

  function subscribe(notify: Listener) {
    const unsubscribe = observe(notify);
    enabled.add(notify);
    if (enabled.size === 1) {
      if (config.visibleOnly) document.addEventListener("visibilitychange", syncVisibility);
      syncVisibility();
    }
    return () => {
      unsubscribe();
      if (!enabled.delete(notify) || enabled.size) return;
      stopPolling();
      if (config.resetWhenIdle) publish(config.initial);
    };
  }

  const peek = () => cache;
  return {
    subscribe, observe, peek,
    useResource(active = true) {
      return useSyncExternalStore(active ? subscribe : observe, peek, peek);
    },
    refresh: () => void poll(),
    dispose() {
      disposed = true;
      stopPolling();
      enabled.clear();
      listeners.clear();
    },
  };
}

export interface CachedResource<T> {
  subscribe: Subscribe;
  subscribeError: Subscribe;
  dispose: () => void;
  useResource: () => T | null;
  /** Kick off the fetch eagerly (idempotent). Call from App mount. */
  prefetch: () => void;
  /** Force a refetch (e.g. after a mutation that changed the underlying data). */
  refresh: () => void;
  /** Read the current cache synchronously (`null` until first fetch resolves). */
  peek: () => T | null;
  /**
   * Subscribe to whether the MOST RECENT fetch attempt failed. A `null`/empty
   * cache can mean either "we asked and there's genuinely nothing" or "the
   * request itself failed and we don't actually know" — those are NOT the same
   * state (fail-loud: no unverified silent fallbacks). Any consumer that treats
   * an empty/absent cache as a meaningful result (e.g. "no roster on disk, fall
   * back to downloading one") must check this first. Clears back to `false` on
   * the next successful fetch.
   */
  useError: () => boolean;
  /** Synchronous (non-reactive) read of the same failure flag as {@link useError}. */
  peekError: () => boolean;
}

export interface CachedResourceConfig<T> {
  /** Fetch the value once. */
  fetcher: (signal: AbortSignal) => Promise<T>;
  /**
   * Value used only as the resolved-promise result when a fetch fails and
   * nothing has ever been cached yet. It is NEVER written into the cache — a
   * failed fetch leaves the cache exactly as it was (`null` if nothing has
   * succeeded yet) and flags {@link CachedResource.useError} instead, so an
   * empty cache always means a genuinely-confirmed empty result, never a
   * swallowed error.
   */
  fallback: T;
}

/**
 * Build a fetch-once-with-refresh singleton resource. The cache is `null` until
 * the first fetch resolves. A failed fetch does NOT settle the cache to
 * `fallback` (that would be indistinguishable from a genuinely empty/absent
 * result) — it leaves the cache untouched and flips {@link CachedResource.useError}
 * so callers can tell "confirmed empty" apart from "unknown, the request failed".
 */
export function createCachedResource<T>(config: CachedResourceConfig<T>): CachedResource<T> {
  let cache: T | null = null;
  let hasError = false;
  let pending: AbortController | undefined;
  let disposed = false;
  const listeners = new Set<Listener>();
  const errors = new Set<Listener>();

  function publish(next: T | null, failed: boolean) {
    const changed = !Object.is(cache, next);
    const errorChanged = hasError !== failed;
    cache = next;
    hasError = failed;
    if (changed) for (const notify of listeners) notify();
    if (errorChanged) for (const notify of errors) notify();
  }

  async function fetchOnce() {
    if (pending || disposed) return;
    const request = new AbortController();
    pending = request;
    try {
      const data = await config.fetcher(request.signal);
      if (!request.signal.aborted) publish(data, false);
      return data;
    } catch {
      if (!request.signal.aborted) publish(cache, true);
      return cache ?? config.fallback;
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  function prefetch() {
    if (cache === null) void fetchOnce();
  }

  function subscribe(notify: Listener) {
    listeners.add(notify);
    prefetch();
    return () => { listeners.delete(notify); };
  }

  function subscribeError(notify: Listener) {
    errors.add(notify);
    return () => { errors.delete(notify); };
  }

  const peek = () => cache;
  const peekError = () => hasError;
  return {
    subscribe, subscribeError, prefetch, peek, peekError,
    useResource() {
      return useSyncExternalStore(subscribe, peek, peek);
    },
    useError() {
      return useSyncExternalStore(subscribeError, peekError, peekError);
    },
    refresh() {
      pending?.abort();
      pending = undefined;
      void fetchOnce();
    },
    dispose() {
      disposed = true;
      pending?.abort();
      listeners.clear();
      errors.clear();
    },
  };
}

/**
 * Local (non-singleton) interval hook. Runs `callback` every `delayMs` while
 * `delayMs` is non-null; pass `null` to pause. Replaces the hand-rolled
 * `setInterval` + cleanup in per-parameter / tick-bump hooks that can't share a
 * module-level singleton (the callback or cadence is component-scoped).
 */
export function useInterval(callback: () => void, delayMs: number | null): void {
  useEffect(() => {
    if (delayMs === null) return;
    const id = window.setInterval(callback, delayMs);
    return () => window.clearInterval(id);
    // The caller owns `callback` identity stability (wrap in useCallback when it
    // closes over changing state, or accept a fresh interval per change).
  }, [callback, delayMs]);
}

import { useSyncExternalStore } from "react";

type Listener = () => void;
type Subscribe = (notify: Listener) => () => void;

export interface PolledResource<T> {
  subscribe: Subscribe;
  observe: Subscribe;
  dispose: () => void;
  useResource: (enabled?: boolean) => T;
  refresh: () => void;
  peek: () => T;
}

export interface PolledResourceConfig<T> {
  fetcher: (signal: AbortSignal) => Promise<T> | T;
  intervalMs: number;
  visibleOnly?: boolean;
  initial: T;
  equals?: (a: T, b: T) => boolean;
  resetWhenIdle?: boolean;
}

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
    } catch (ignored) { void ignored; } finally {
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
  useResource: (revalidate?: boolean) => T | null;
  subscribeFresh: Subscribe;
  prefetch: () => void;
  refresh: () => void;
  peek: () => T | null;
  useError: () => boolean;
  peekError: () => boolean;
}

export interface CachedResourceConfig<T> {
  fetcher: (signal: AbortSignal) => Promise<T>;
  fallback: T;
}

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

  function refresh() {
    pending?.abort();
    pending = undefined;
    void fetchOnce();
  }

  const prefetch = () => { if (cache === null) void fetchOnce(); };
  const subscribe: Subscribe = notify => {
    listeners.add(notify);
    prefetch();
    return () => { listeners.delete(notify); };
  };

  const subscribeFresh: Subscribe = notify => {
    if (!listeners.size) refresh();
    return subscribe(notify);
  };
  const subscribeError: Subscribe = notify => {
    errors.add(notify);
    return () => { errors.delete(notify); };
  };
  const peek = () => cache;
  const peekError = () => hasError;
  return {
    subscribe, subscribeFresh, subscribeError, prefetch, refresh, peek, peekError,
    useResource(revalidate = false) {
      return useSyncExternalStore(revalidate ? subscribeFresh : subscribe, peek, peek);
    },
    useError: () => useSyncExternalStore(subscribeError, peekError, peekError),
    dispose() {
      disposed = true;
      pending?.abort();
      listeners.clear();
      errors.clear();
    },
  };
}

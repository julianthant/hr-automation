import { useMemo, useSyncExternalStore } from "react";
import { useScopedState } from "./useScopedState.js";

type Reader<K, T> = (key: K, signal: AbortSignal) => Promise<T>;

interface Snapshot<T> {
  data?: T;
  error?: Error;
  loading: boolean;
}

export function createReadResource<K, T>(key: K | null, read: Reader<K, T>, delay = 0) {
  const listeners = new Set<() => void>();
  const initial: Snapshot<T> = { loading: key !== null };
  let state = initial;
  let pending: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function publish(next: Snapshot<T>) {
    state = next;
    for (const notify of listeners) notify();
  }

  function cancel() {
    clearTimeout(timer);
    pending?.abort();
    pending = undefined;
  }

  async function load(input: K, signal: AbortSignal) {
    try {
      const data = await read(input, signal);
      if (!signal.aborted) publish({ data, loading: false });
    } catch (reason) {
      const error = reason instanceof Error ? reason : new Error(String(reason));
      if (!signal.aborted) publish({ data: state.data, error, loading: false });
    }
  }

  function refresh() {
    if (key === null || !listeners.size) return;
    cancel();
    pending = new AbortController();
    const { signal } = pending;
    if (!state.loading) publish({ data: state.data, loading: true });
    if (signal.aborted) return;
    if (delay) timer = setTimeout(() => void load(key, signal), delay);
    else void load(key, signal);
  }

  function subscribe(notify: () => void) {
    listeners.add(notify);
    if (listeners.size === 1 || state.error) refresh();
    return () => {
      if (!listeners.delete(notify) || listeners.size) return;
      cancel();
      state = initial;
    };
  }

  function replace(data: T) {
    if (!listeners.size) return;
    cancel();
    publish({ data, loading: false });
  }

  return { subscribe, peek: () => state, refresh, replace };
}

export function useRead<K, T>(key: K | null, read: Reader<K, T>, delay = 0) {
  const resource = useMemo(() => createReadResource(key, read, delay), [key, read, delay]);
  const state = useSyncExternalStore(resource.subscribe, resource.peek, resource.peek);
  return { ...state, refresh: resource.refresh, replace: resource.replace };
}

export function useLastSuccess<T>(scope: unknown, data: T | undefined) {
  const [prior, remember] = useScopedState(scope, data);
  if (data !== undefined && !Object.is(prior, data)) remember(data);
  return data === undefined ? prior : data;
}

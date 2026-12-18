import { useMemo, useSyncExternalStore } from "react";
import { compact } from "@/lib/utils";
import { sseHub } from "@/lib/sse-hub";

type StreamParams = {
  workflow: string;
  itemId: string | null;
  runId: string | null;
  date: string;
};

interface SseHistoryStreamOptions<T> {
  enabled?: boolean;
  buildParams?: (params: StreamParams) => Record<string, unknown>;
  replaceFn?: (entries: T[]) => T[];
  appendFn?: (prev: T[], entries: T[]) => T[];
}

export function createHistoryStore<T>(
  topic: string,
  params: StreamParams,
  { enabled = true, buildParams, replaceFn, appendFn }: SseHistoryStreamOptions<T>,
  hub: Pick<typeof sseHub, "subscribe"> = sseHub,
) {
  const { workflow, itemId, runId, date } = params;
  const initial = { entries: [] as T[], loading: enabled && Boolean(itemId) };
  let snapshot: typeof initial & { disconnected?: boolean } = initial;

  function subscribe(notify: () => void) {
    if (!initial.loading) return () => {};
    const query = buildParams ? buildParams(params) : compact({ workflow, id: itemId, runId, date });
    let active = true;
    let connection: number | undefined;
    const stop = hub.subscribe<T[]>(topic, query, (batch, _event, source) => {
      if (!active || !Array.isArray(batch)) return;
      if (connection === source && batch.length === 0) return;
      const entries = connection !== source
        ? replaceFn?.(batch) ?? batch
        : appendFn?.(snapshot.entries, batch) ?? [...snapshot.entries, ...batch];
      connection = source;
      snapshot = { entries, loading: false };
      notify();
    }, () => {
      if (!active) return;
      connection = undefined;
      if (snapshot.disconnected) return;
      snapshot = { ...snapshot, loading: false, disconnected: true };
      notify();
    });

    return () => {
      active = false;
      stop();
      snapshot = initial;
    };
  }

  return { subscribe, snapshot: () => snapshot };
}

export function useSseHistoryStream<T>(
  topic: string,
  { workflow, itemId, runId, date }: StreamParams,
  { enabled, buildParams, replaceFn, appendFn }: SseHistoryStreamOptions<T> = {},
) {
  const store = useMemo(() => createHistoryStore<T>(
    topic, { workflow, itemId, runId, date }, { enabled, buildParams, replaceFn, appendFn },
  ), [topic, workflow, itemId, runId, date, enabled, buildParams, replaceFn, appendFn]);
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}

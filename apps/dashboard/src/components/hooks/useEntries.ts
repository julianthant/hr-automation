import { useMemo, useSyncExternalStore } from "react";
import { toast } from "@/lib/notify";
import type { TrackerEntry } from "@/components/shared/types";
import { dateLocal } from "../../lib/utils";
import { sseHub } from "@/lib/sse-hub";
import { createEntryList } from "../../lib/entry-list.js";

interface UseEntriesResult {
  entries: TrackerEntry[];
  entriesKey: string;
  workflows: string[];
  wfCounts: Record<string, number>;
  wfQueuedCounts: Record<string, number>;
  failureCounts: Record<string, number>;
  connected: boolean;
  loading: boolean;
}

type EntriesEnvelope = {
  entries: TrackerEntry[];
  workflows: string[];
  wfCounts?: Record<string, number>;
  wfQueuedCounts?: Record<string, number>;
  failureCounts?: Record<string, number>;
};

export function isEntriesEnvelope(value: unknown): value is EntriesEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const envelope = value as Record<string, unknown>;
  return Array.isArray(envelope.entries) && Array.isArray(envelope.workflows);
}

type Subscribe = (
  params: { workflow: string; date?: string },
  receive: (value: unknown) => void,
  disconnect: () => void,
) => () => void;

function unchanged<T extends string[] | Record<string, number>>(previous: T, next: T): T {
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}

function applyUpdate(state: UseEntriesResult, data: EntriesEnvelope, entries: TrackerEntry[], key: string) {
  const workflows = unchanged(state.workflows, data.workflows);
  const wfCounts = data.wfCounts ? unchanged(state.wfCounts, data.wfCounts) : state.wfCounts;
  const wfQueuedCounts = unchanged(state.wfQueuedCounts, data.wfQueuedCounts ?? {});
  const failureCounts = unchanged(state.failureCounts, data.failureCounts ?? {});
  if (state.connected && entries === state.entries && workflows === state.workflows &&
    wfCounts === state.wfCounts && wfQueuedCounts === state.wfQueuedCounts && failureCounts === state.failureCounts) {
    return state;
  }
  return { entries, entriesKey: key, workflows, wfCounts, wfQueuedCounts, failureCounts, connected: true, loading: false };
}

export function createEntriesStore(workflow: string, date: string, listen: Subscribe) {
  let state: UseEntriesResult = {
    entries: [], entriesKey: "", workflows: [], wfCounts: {}, wfQueuedCounts: {}, failureCounts: {},
    connected: false, loading: true,
  };
  const key = workflow + "|" + date;

  function subscribe(notify: () => void) {
    let active = true;
    let list = createEntryList();
    const params = date && date !== dateLocal() ? { workflow, date } : { workflow };
    const stop = listen(params, value => {
      if (!active) return;
      if (!isEntriesEnvelope(value)) {
        toast.error("Dashboard received a malformed update", {
          id: "entries-malformed-sse-envelope",
          description: "Refresh to recover if the queue stops updating.",
        });
        return;
      }
      const next = applyUpdate(state, value, list.update(value.entries), key);
      if (state === next) return;
      state = next;
      notify();
    }, () => {
      if (!active) return;
      list = createEntryList();
      if (!state.loading && !state.connected) return;
      state = { ...state, loading: false, connected: false };
      notify();
    });
    return () => {
      active = false;
      stop();
    };
  }

  return { subscribe, snapshot: () => state };
}

const listen: Subscribe = (params, receive, disconnect) => sseHub.subscribe("entries", params, receive, disconnect);

export function useEntries(workflow: string, date: string): UseEntriesResult {
  const store = useMemo(() => createEntriesStore(workflow, date, listen), [workflow, date]);
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}

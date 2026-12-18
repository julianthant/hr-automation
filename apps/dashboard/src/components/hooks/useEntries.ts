import { groupMergedEntries } from "../shared/entry-display.js";
import { useMemo, useSyncExternalStore } from "react";
import { toast } from "@/lib/notify";
import type { TrackerEntry } from "@/components/shared/types";
import { dateLocal } from "../../lib/utils";
import { sseHub } from "@/lib/sse-hub";
import { createEntryList } from "../../lib/entry-list.js";

type Groups = ReturnType<typeof groupMergedEntries>;
export type Receive = (entries: TrackerEntry[], groups: Groups, previous: Groups) => void;

export type QueueState = "pending" | "unavailable" | "retained" | "live";

interface UseEntriesResult {
  countsAvailable: boolean;
  groups: Groups;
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

function validCounts(value: unknown): value is Record<string, number> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    Object.values(value).every(count => Number.isSafeInteger(count) && count >= 0));
}

export function queueState({ loading, connected, entriesKey }: UseEntriesResult): QueueState {
  if (loading) return "pending";
  if (connected) return "live";
  return entriesKey ? "retained" : "unavailable";
}

function applyUpdate(state: UseEntriesResult, data: EntriesEnvelope, entries: TrackerEntry[], key: string) {
  const workflows = unchanged(state.workflows, data.workflows);
  const { wfCounts: totals, failureCounts: failures } = data;
  const hasTotals = validCounts(totals);
  const hasFailures = validCounts(failures);
  const countsAvailable = hasTotals && hasFailures;
  const wfCounts = unchanged(state.wfCounts, hasTotals ? totals : {});
  const wfQueuedCounts = unchanged(state.wfQueuedCounts, data.wfQueuedCounts ?? {});
  const failureCounts = unchanged(state.failureCounts, hasFailures ? failures : {});
  if (state.connected && countsAvailable === state.countsAvailable && entries === state.entries && workflows === state.workflows &&
    wfCounts === state.wfCounts && wfQueuedCounts === state.wfQueuedCounts && failureCounts === state.failureCounts) {
    return state;
  }
  const groups = entries === state.entries ? state.groups : groupMergedEntries(entries);
  return { countsAvailable, groups, entries, entriesKey: key, workflows, wfCounts, wfQueuedCounts, failureCounts, connected: true, loading: false };
}

export function createEntriesStore(workflow: string, date: string, listen: Subscribe, receive?: Receive) {
  let state: UseEntriesResult = {
    groups: [], entries: [], entriesKey: "", workflows: [], wfCounts: {}, wfQueuedCounts: {}, failureCounts: {},
    countsAvailable: false, connected: false, loading: true,
  };
  const key = workflow + "|" + date;

  function subscribe(notify: () => void) {
    let active = true;
    let list = createEntryList();
    const params = date && date !== dateLocal() ? { workflow, date } : { workflow };
    function disconnect() {
      if (!active || (!state.loading && !state.connected)) return;
      list = createEntryList();
      state = { ...state, loading: false, connected: false };
      notify();
    }
    const stop = listen(params, value => {
      if (!active) return;
      if (!isEntriesEnvelope(value)) {
        disconnect();
        toast.error("Dashboard received a malformed update", {
          id: "entries-malformed-sse-envelope",
          description: "Refresh to recover if the queue stops updating.",
        });
        return;
      }
      const next = applyUpdate(state, value, list.update(value.entries), key);
      if (state === next) return;
      const previous = state;
      state = next;
      if (!previous.connected || previous.entries !== next.entries) {
        receive?.(next.entries, next.groups, previous.connected ? previous.groups : []);
      }
      notify();
    }, disconnect);
    return () => {
      active = false;
      stop();
    };
  }

  return { subscribe, snapshot: () => state };
}

const listen: Subscribe = (params, receive, disconnect) => sseHub.subscribe("entries", params, receive, disconnect);

export function useEntries(workflow: string, date: string, receive: Receive): UseEntriesResult {
  const store = useMemo(() => createEntriesStore(workflow, date, listen, receive), [workflow, date, receive]);
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}

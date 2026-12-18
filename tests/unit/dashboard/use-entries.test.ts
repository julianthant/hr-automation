import { test } from "vitest";
import assert from "node:assert/strict";
import { createEntriesStore, isEntriesEnvelope, queueState } from "../../../apps/dashboard/src/components/hooks/useEntries.js";
import { summarizeOverview } from "../../../apps/dashboard/src/components/overview/OverviewPanel.js";
import { buildEntriesHash, entryRenderHash } from "../../../apps/dashboard/src/lib/entry-list.js";
import type { TrackerEntry } from "../../../apps/dashboard/src/components/shared/types.js";

function feed(date = "2026-05-07") {
  let receive!: (value: unknown) => void;
  let disconnect!: () => void;
  let notifications = 0;
  let stopped = false;
  const store = createEntriesStore("ocr", date, (params, deliver, offline) => {
    assert.deepEqual(params, { workflow: "ocr", date });
    receive = deliver;
    disconnect = offline;
    return () => { stopped = true; };
  });
  const stop = store.subscribe(() => { notifications++; });
  return { receive, disconnect, stop, snapshot: store.snapshot, notifications: () => notifications, stopped: () => stopped };
}

const one: TrackerEntry = {
  workflow: "ocr", id: "a", runId: "a#1", status: "pending", timestamp: "2026-05-07T12:00:00Z",
};
const two: TrackerEntry = { ...one, id: "b", runId: "b#1", timestamp: "2026-05-07T13:00:00Z" };
const update = { entries: [one, two], workflows: ["ocr"], wfCounts: { ocr: 2 }, wfQueuedCounts: { ocr: 2 } };

test("initial failure, reconnect, retained rows and a fresh empty day are distinct", () => {
  const stream = feed();
  assert.equal(queueState(stream.snapshot()), "pending");
  stream.disconnect();
  assert.equal(queueState(stream.snapshot()), "unavailable");
  assert.equal(summarizeOverview(stream.snapshot()), null);
  stream.receive({ ...update, failureCounts: { ocr: 1 } });
  assert.equal(queueState(stream.snapshot()), "live");
  assert.equal(summarizeOverview(stream.snapshot())?.okRate, 50);
  stream.disconnect();
  assert.equal(queueState(stream.snapshot()), "retained");
  assert.equal(stream.snapshot().entries.length, 2);
  stream.receive({ entries: [], workflows: ["ocr"], wfCounts: { ocr: 0 }, failureCounts: {} });
  assert.equal(queueState(stream.snapshot()), "live");
  assert.deepEqual(summarizeOverview(stream.snapshot()), { totalRuns: 0, totalFailed: 0, okRate: null, rows: [] });
  stream.disconnect();
  assert.equal(queueState(stream.snapshot()), "retained");
  stream.stop();
});

test("sparse failures are meaningful only with a complete current totals map", () => {
  const stream = feed();
  stream.receive({ ...update, failureCounts: {} });
  assert.equal(summarizeOverview(stream.snapshot())?.okRate, 100);
  for (const value of [update, { ...update, wfCounts: undefined, failureCounts: {} },
    { ...update, wfCounts: {}, failureCounts: {} }, { ...update, failureCounts: { ocr: -1 } },
    { ...update, failureCounts: { unknown: 1 } }]) {
    stream.receive(value);
    assert.equal(summarizeOverview(stream.snapshot()), null);
  }
  stream.receive({ ...update, failureCounts: { ocr: 3 } });
  assert.equal(summarizeOverview(stream.snapshot())?.okRate, null);
  assert.equal(summarizeOverview(stream.snapshot())?.totalFailed, 3);
  stream.stop();
});

test("an empty first snapshot establishes the date and a repeat leaves the store untouched", () => {
  const stream = feed();
  assert.equal(stream.snapshot().loading, true);
  stream.receive({ entries: [], workflows: [] });
  const first = stream.snapshot();
  assert.equal(first.entriesKey, "ocr|2026-05-07");
  assert.equal(first.connected, true);
  assert.equal(first.loading, false);
  stream.receive({ entries: [], workflows: [] });
  assert.equal(stream.snapshot(), first);
  assert.equal(stream.notifications(), 1);
  stream.stop();
});

test("one delivery publishes one change and updates other workflow counts without rebuilding the queue", () => {
  const stream = feed();
  stream.receive(update);
  const initial = stream.snapshot();
  assert.deepEqual(initial.entries.map(row => row.id), ["b", "a"]);
  stream.receive({ entries: [one, two], workflows: ["ocr", "other"], wfCounts: { ocr: 2, other: 3 } });
  const next = stream.snapshot();
  assert.equal(stream.notifications(), 2);
  assert.equal(next.entries, initial.entries);
  assert.equal(next.wfCounts.other, 3);
  assert.deepEqual(next.wfQueuedCounts, {});
  stream.stop();
});

test("a status change preserves unaffected rows and reconnect replaces the snapshot", () => {
  const stream = feed();
  stream.receive(update);
  const previous = stream.snapshot().entries;
  const changed = { ...update, entries: [{ ...one, status: "done" }, { ...two }] };
  stream.receive(changed);
  const current = stream.snapshot().entries;
  assert.equal(current[0], previous[0]);
  assert.equal(current[1].status, "done");
  stream.disconnect();
  assert.equal(stream.snapshot().connected, false);
  stream.receive(changed);
  assert.equal(stream.snapshot().connected, true);
  assert.notEqual(stream.snapshot().entries[0], current[0]);
  stream.stop();
});

test("the subscription ignores stale deliveries after the user switches dates", () => {
  const old = feed();
  old.receive(update);
  old.stop();
  assert.equal(old.stopped(), true);
  const next = feed("2026-05-08");
  old.receive({ workflows: [], entries: [] });
  old.disconnect();
  assert.equal(old.notifications(), 1);
  assert.deepEqual(next.snapshot().entries, []);
  assert.equal(next.snapshot().entriesKey, "");
  next.stop();
});

test("isEntriesEnvelope accepts only shallow entries payloads", () => {
  assert.equal(isEntriesEnvelope({ entries: [], workflows: [], wfCounts: {}, failureCounts: {} }), true);
  assert.equal(isEntriesEnvelope({ entries: {}, workflows: [] }), false);
  assert.equal(isEntriesEnvelope({ entries: [], workflows: {} }), false);
  assert.equal(isEntriesEnvelope(null), false);
});

test("buildEntriesHash fingerprints entries in one stable pass", () => {
  const entries: TrackerEntry[] = [
    {
      workflow: "ocr",
      id: "item-1",
      runId: "item-1#1",
      status: "running",
      step: "matching",
      timestamp: "2026-05-14T10:00:00.000Z",
      firstLogTs: "2026-05-14T10:00:01.000Z",
      lastLogTs: "2026-05-14T10:00:02.000Z",
    },
  ];

  assert.equal(
    buildEntriesHash(entries),
    "item-1|running|matching|2026-05-14T10:00:00.000Z|2026-05-14T10:00:01.000Z|2026-05-14T10:00:02.000Z|item-1#1|;",
  );
});

test("entryRenderHash ignores unread data payload fields", () => {
  const base: TrackerEntry = {
    workflow: "ocr",
    id: "ocr-prep-1",
    runId: "ocr-prep-1#1",
    status: "done",
    step: "awaiting-approval",
    timestamp: "2026-05-14T10:00:00.000Z",
    lastLogMessage: "Awaiting approval",
    data: {
      __subject: "Oath Signature · #1234",
      __name: "Oath Signature · #1234",
      mode: "prepare",
      records: "[{\"large\":\"payload\"}]",
    },
  };

  assert.equal(
    entryRenderHash({
      ...base,
      data: {
        ...base.data,
        records: "[{\"different\":\"payload\"}]",
        someInternalDebugBlob: "unread",
      },
    }),
    entryRenderHash(base),
  );
});

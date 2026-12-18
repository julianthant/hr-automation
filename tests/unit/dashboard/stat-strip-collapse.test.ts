import { test } from "vitest";
import assert from "node:assert/strict";

import { collapseEntriesForStatStrip } from "../../../apps/dashboard/src/components/queue-panel/stat-strip-collapse.js";
import { countEntriesByQueueStatus } from "../../../apps/dashboard/src/components/queue-panel/queue-status.js";
import type { TrackerEntry } from "../../../apps/dashboard/src/components/shared/types.js";

function row(
  id: string,
  status: TrackerEntry["status"],
  opts: Partial<Pick<TrackerEntry, "workflow" | "parentRunId" | "timestamp" | "step">> = {},
): TrackerEntry {
  return {
    id,
    status,
    workflow: opts.workflow ?? "active-check",
    timestamp: opts.timestamp ?? "2026-05-11T12:00:00.000Z",
    runId: id,
    data: {},
    ...(opts.parentRunId !== undefined ? { parentRunId: opts.parentRunId } : {}),
    ...(opts.step !== undefined ? { step: opts.step } : {}),
  };
}

test("collapseEntriesForStatStrip merges same-parent daemon members into one row", () => {
  const pid = "batch-run";
  const input = [
    row("id1", "done", { parentRunId: pid }),
    row("id2", "done", { parentRunId: pid }),
    row("solo", "running"),
  ];

  const out = collapseEntriesForStatStrip(input);
  assert.equal(out.length, 2);

  const counts = countEntriesByQueueStatus(out);
  assert.equal(counts.done, 1);
  assert.equal(counts.running, 1);
});

test("collapseEntriesForStatStrip rollup prefers queue bucket when any child is queued", () => {
  const pid = "p2";
  const input = [
    row("id1", "done", { parentRunId: pid }),
    row("id2", "pending", { parentRunId: pid }),
  ];

  const out = collapseEntriesForStatStrip(input);
  assert.equal(out.length, 1);
  const counts = countEntriesByQueueStatus(out);
  assert.equal(counts.pending, 1);
});

test("collapseEntriesForStatStrip two distinct batches → two synth rows + done rollup", () => {
  const input = [
    row("a1", "done", { parentRunId: "batch-a" }),
    row("a2", "done", { parentRunId: "batch-a" }),
    row("b1", "done", { parentRunId: "batch-b" }),
  ];

  const collapsed = collapseEntriesForStatStrip(input);
  assert.equal(collapsed.length, 2);
  const counts = countEntriesByQueueStatus(collapsed);
  assert.equal(counts.done, 2);
});

test("collapseEntriesForStatStrip: an approved operation counts as its done rollup, not coordinator+synth (ISS-005)", () => {
  const opRun = "op-run";
  const input: TrackerEntry[] = [
    {
      id: "op",
      status: "running",
      step: "approved",
      workflow: "oath-signature",
      timestamp: "2026-06-29T12:00:00.000Z",
      runId: opRun,
      data: { archetype: "operation" },
    },
    {
      id: "m1",
      status: "done",
      workflow: "oath-signature",
      timestamp: "2026-06-29T12:00:01.000Z",
      runId: "m1",
      parentRunId: opRun,
      data: { archetype: "operation-member" },
    },
    {
      id: "m2",
      status: "done",
      workflow: "oath-signature",
      timestamp: "2026-06-29T12:00:02.000Z",
      runId: "m2",
      parentRunId: opRun,
      data: { archetype: "operation-member" },
    },
  ];

  const out = collapseEntriesForStatStrip(input);
  assert.equal(out.length, 1);
  const counts = countEntriesByQueueStatus(out);
  assert.equal(counts.done, 1);
  assert.equal(counts.running ?? 0, 0);
  assert.equal(counts.failed ?? 0, 0);
});

test("collapseEntriesForStatStrip: a cancelled member rolls up to Cancel, not Failed (ISS-010)", () => {
  const pid = "batch-cancel";
  const input = [
    row("c1", "done", { parentRunId: pid }),
    row("c2", "failed", { parentRunId: pid, step: "cancelled" }),
  ];

  const out = collapseEntriesForStatStrip(input);
  assert.equal(out.length, 1);
  const counts = countEntriesByQueueStatus(out);
  assert.equal(counts.cancelled, 1);
  assert.equal(counts.failed ?? 0, 0);
});

test("collapseEntriesForStatStrip: a genuine member failure still rolls up to Failed (precedence over cancel)", () => {
  const pid = "batch-mixed";
  const input = [
    row("f1", "failed", { parentRunId: pid }),
    row("f2", "failed", { parentRunId: pid, step: "cancelled" }),
  ];

  const out = collapseEntriesForStatStrip(input);
  const counts = countEntriesByQueueStatus(out);
  assert.equal(counts.failed, 1);
  assert.equal(counts.cancelled ?? 0, 0);
});

test("collapseEntriesForStatStrip: a PARTIAL member failure rolls up to Done, not Failed", () => {
  const pid = "op-partial";
  const input = [
    row("d1", "done", { parentRunId: pid }),
    row("d2", "done", { parentRunId: pid }),
    row("f1", "failed", { parentRunId: pid }),
  ];

  const out = collapseEntriesForStatStrip(input);
  assert.equal(out.length, 1);
  const counts = countEntriesByQueueStatus(out);
  assert.equal(counts.done, 1);
  assert.equal(counts.failed ?? 0, 0);
});

test("collapseEntriesForStatStrip: a WHOLESALE member failure (nothing succeeded) still rolls up to Failed", () => {
  const pid = "op-total";
  const input = [
    row("f1", "failed", { parentRunId: pid }),
    row("f2", "failed", { parentRunId: pid }),
  ];

  const out = collapseEntriesForStatStrip(input);
  assert.equal(out.length, 1);
  const counts = countEntriesByQueueStatus(out);
  assert.equal(counts.failed, 1);
  assert.equal(counts.done ?? 0, 0);
});

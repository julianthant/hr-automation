import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { computeFailureCounts } from "../../../src/tracker/dashboard/failures.js";
import type { TrackerEntry } from "../../../src/tracker/jsonl.js";

function entry(p: Partial<TrackerEntry>): TrackerEntry {
  return {
    workflow: "separations",
    timestamp: "2026-04-28T10:00:00.000Z",
    id: "DOC-1",
    runId: "DOC-1#1",
    status: "done",
    data: {},
    ...p,
  };
}

describe("computeFailureCounts", () => {
  it("counts unique ids whose latest entry per runId is failed", () => {
    const entries = [
      entry({ id: "A", status: "running", timestamp: "2026-04-28T10:00:00Z" }),
      entry({ id: "A", status: "failed", timestamp: "2026-04-28T10:05:00Z" }),
      entry({ id: "B", status: "done", timestamp: "2026-04-28T10:10:00Z" }),
      entry({ id: "C", status: "failed", timestamp: "2026-04-28T10:12:00Z" }),
    ];
    assert.equal(computeFailureCounts(entries), 2); // A, C
  });

  it("collapses retries: B#1 failed then B#2 done → not counted", () => {
    const entries = [
      entry({ id: "B", runId: "B#1", status: "failed", timestamp: "2026-04-28T10:00:00Z" }),
      entry({ id: "B", runId: "B#2", status: "done", timestamp: "2026-04-28T10:10:00Z" }),
    ];
    // The latest run for id B is done, so B should NOT be counted as a failure.
    // (computeFailureCounts dedupes by id, keeping latest run.)
    assert.equal(computeFailureCounts(entries), 0);
  });

  it("counts B if its latest run is failed regardless of older run state", () => {
    const entries = [
      entry({ id: "B", runId: "B#1", status: "done", timestamp: "2026-04-28T10:00:00Z" }),
      entry({ id: "B", runId: "B#2", status: "failed", timestamp: "2026-04-28T10:10:00Z" }),
    ];
    assert.equal(computeFailureCounts(entries), 1);
  });

  it("returns 0 for an empty list", () => {
    assert.equal(computeFailureCounts([]), 0);
  });
});

describe("computeFailureCounts — operator-resolved exclusions (E2E-009)", () => {
  it("excludes cancelled and discarded rows from the bell count", () => {
    const entries = [
      entry({ id: "a", runId: "r1", status: "failed", step: "cancelled", timestamp: "2026-06-12T10:00:00Z" }),
      entry({ id: "b", runId: "r2", status: "failed", step: "discarded", timestamp: "2026-06-12T10:01:00Z" }),
      entry({ id: "c", runId: "r3", status: "failed", step: "submit", timestamp: "2026-06-12T10:02:00Z" }),
    ];
    assert.equal(computeFailureCounts(entries), 1);
  });
});

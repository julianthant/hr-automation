import { describe, it, beforeEach, afterEach, vi } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { closeStateDbForTests } from "@hr-automation/tracker/state/db";
import { trackEvent } from "@hr-automation/tracker/jsonl";
import { buildRetryHandler } from "@hr-automation/operations/control/ops/retry";

vi.mock("@hr-automation/operations/dispatch", () => ({
  enqueueFromHttp: vi.fn().mockResolvedValue({ ok: true, workflow: "work-study", enqueued: 1 }),
}));

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "retry-rescue-"));
});
afterEach(() => {
  closeStateDbForTests(tmp);
  if (tmp && existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("retry JSONL rescue branch (Finding #14 — pruned SQLite row)", () => {
  it("falls back to JSONL reconstruction and calls enqueueFromHttp when no SQLite task row exists", async () => {
    const runId = "pruned-run-001";
    const itemId = "9999";

    trackEvent(
      {
        workflow: "work-study",
        timestamp: "2026-05-23T10:00:00.000Z",
        id: itemId,
        runId,
        status: "pending",
        data: {
          archetype: "single",
          emplId: itemId,
          effectiveDate: "2026-05-01",
          __name: "Pruned Person",
          __id: itemId,
          __subject: "Pruned Person",
          __queueTitle: "Pruned Person — work-study",
        },
        input: { emplId: itemId, effectiveDate: "2026-05-01" },
      },
      tmp,
    );
    trackEvent(
      {
        workflow: "work-study",
        timestamp: "2026-05-23T10:01:00.000Z",
        id: itemId,
        runId,
        status: "failed",
        step: "transaction:failed",
        data: {
          archetype: "single",
          emplId: itemId,
          effectiveDate: "2026-05-01",
          __name: "Pruned Person",
          __id: itemId,
          __subject: "Pruned Person",
          __queueTitle: "Pruned Person — work-study",
        },
        error: "timeout",
      },
      tmp,
    );

    const result = await buildRetryHandler(tmp)({
      workflow: "work-study",
      id: itemId,
      runId,
    });

    assert.equal(result.ok, true, `expected ok:true, got: ${JSON.stringify(result)}`);

    const { enqueueFromHttp } = await import("@hr-automation/operations/dispatch");
    const mockFn = enqueueFromHttp as ReturnType<typeof vi.fn>;
    assert.equal(mockFn.mock.calls.length >= 1, true, "enqueueFromHttp must be called on the JSONL rescue path");

    const [calledWorkflow, calledInputs] = mockFn.mock.calls[0] as [string, unknown[]];
    assert.equal(calledWorkflow, "work-study");
    assert.ok(Array.isArray(calledInputs) && calledInputs.length === 1, "one input reconstructed");
    const reconstructed = calledInputs[0] as Record<string, unknown>;
    assert.equal(reconstructed.emplId, itemId, "reconstructed input carries correct emplId");
    assert.equal(reconstructed.effectiveDate, "2026-05-01", "reconstructed input carries correct effectiveDate");
  });

  it("returns a structured error when the SQLite row is pruned AND the JSONL has no entries for the id", async () => {
    const result = await buildRetryHandler(tmp)({
      workflow: "work-study",
      id: "no-such-id",
      runId: "no-such-run",
    });

    assert.equal(result.ok, false, "must fail when both SQLite and JSONL are empty");
    assert.match(
      result.error ?? "",
      /no SQLite task record AND no tracker entries|cannot reconstruct retry payload/,
      "error must mention the reconstruction failure",
    );
  });
});

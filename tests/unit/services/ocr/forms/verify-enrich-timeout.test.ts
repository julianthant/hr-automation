import type { VerifyPreviewRecord } from "@hr-automation/workflows/forms/verify";
import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";

const watchControl = vi.hoisted(() => ({ failureKind: "timeout" }));

vi.mock("@hr-automation/runtime/delegate", () => ({
  delegateToAllImpl: vi.fn(
    async (opts: { inputs: unknown[]; deriveItemId: (i: unknown) => string }) =>
      opts.inputs.map((input, index) => ({
        itemId: opts.deriveItemId(input),
        runId: `child-run-${index + 1}`,
      })),
  ),
}));

vi.mock("@hr-automation/services/ocr/prepare-abort", () => ({
  isOcrPrepareAbortRequested: vi.fn(() => false),
  isOperatorDiscardAbortError: (err: unknown) =>
    err instanceof Error && err.name === "OcrPrepareOperatorDiscardAbort",
}));

vi.mock("@hr-automation/tracker/tasks/store", () => ({
  openTaskStore: vi.fn(() => ({ db: {} })),
  cancelQueuedChildTasksForParentRun: vi.fn(() => 0),
}));

vi.mock("@hr-automation/runtime/watch-child-runs", () => {
  class ChildWatchError extends Error {
    constructor(public readonly kind: string, message: string, public readonly pendingItemIds: string[]) {
      super(message);
      this.name = "ChildWatchError";
    }
  }
  return {
  ChildWatchError,
  isChildWatchError: (error: unknown) => error instanceof ChildWatchError,
  watchChildRuns: vi.fn(
    async (opts: {
      workflow: string;
      expectedItemIds: string[];
      onProgress?: (
        outcome: {
          workflow: string;
          itemId: string;
          runId: string;
          status: "done" | "failed";
          data?: Record<string, string>;
          terminalEntry?: { data?: Record<string, string> };
        },
        remaining: number,
      ) => void;
    }) => {
      if (opts.workflow === "person-lookup") {
        const firstItemId = opts.expectedItemIds[0] ?? "";
        opts.onProgress?.(
          {
            workflow: "person-lookup",
            itemId: firstItemId,
            runId: "pl-run-settled",
            status: "done",
            data: {
              emplId: privateValue("id:dfa73f9264a72c07"),
              activeStatus: "active",
              employmentDate: "2026-04-01",
              oathDate: "2026-04-23",
              searchName: privateValue("name:17a6fb0c3906628f"),
            },
            terminalEntry: { data: { __traceId: "vf-101010-plok" } },
          },
          opts.expectedItemIds.length - 1,
        );
        const timeoutMs = 500;
        throw new ChildWatchError(
          watchControl.failureKind,
          `watchChildRuns timeout (${timeoutMs}ms) — still waiting for: ${opts.expectedItemIds[1] ?? ""}`,
          opts.expectedItemIds.slice(1),
        );
      }
      const itemId = opts.expectedItemIds[0] ?? "";
      const outcome = {
        workflow: "i9-lookup",
        itemId,
        runId: "i9-run-ok",
        status: "done" as const,
        data: { signerName: "Smith, John", i9Status: "signed" },
        terminalEntry: { data: { __traceId: "vf-101010-i9ok" } },
      };
      opts.onProgress?.(outcome, 0);
      return [outcome];
    },
  ),
  };
});

describe("verifyOcrFormSpec.enrichRecords timeout handling (ISS-003)", () => {
  it("resolves with a partial report when person-lookup times out (not a hard-fail)", async () => {
    vi.resetModules();
    const { verifyOcrFormSpec } = await import(
      "@hr-automation/workflows/forms/verify"
    );

    const records: VerifyPreviewRecord[] = [
      {
        formKind: "oath",
        sourcePage: 1,
        printedName: privateValue("name:17a6fb0c3906628f"),
        employeeId: "",
        paperEmploymentDate: null,
        paperDateSigned: null,
        employeeSigned: true,
        officerSigned: false,
        paperOfficialName: null,
        documentType: "expected",
        originallyMissing: [],
        notes: [],
        name: privateValue("name:17a6fb0c3906628f"),
        matchState: "extracted",
        selected: true,
        warnings: [],
        checks: [],
      },
      {
        formKind: "oath",
        sourcePage: 2,
        printedName: "Smith, Bob",
        employeeId: "",
        paperEmploymentDate: null,
        paperDateSigned: null,
        employeeSigned: true,
        officerSigned: true,
        paperOfficialName: null,
        documentType: "expected",
        originallyMissing: [],
        notes: [],
        name: "Smith, Bob",
        matchState: "extracted",
        selected: true,
        warnings: [],
        checks: [],
      },
    ];

    let threw: unknown;
    try {
      await verifyOcrFormSpec.enrichRecords?.({
        records,
        runId: "ocr-run-timeout",
        sessionId: "session-timeout",
        trackerDir: "unused",
        date: "2026-06-17",
        parentSubject: undefined,
        rootTracePrefix: "vf-101010",
        runOptions: undefined,
        emitProgress: () => {},
      });
    } catch (err) {
      threw = err;
    }

    assert.strictEqual(
      threw,
      undefined,
      `enrichRecords must NOT throw on a watchChildRuns timeout — instead it should surface a partial report. Got: ${String(threw)}`,
    );

    assert.equal(
      records[0]?.personLookupStatus,
      "completed",
      "record 0 person-lookup settled before the timeout — must be marked completed",
    );
    assert.equal(
      records[0]?.activeStatus,
      "active",
      "record 0 must carry its enriched activeStatus",
    );

    assert.equal(
      records[1]?.personLookupStatus,
      "failed",
      "record 1 person-lookup timed out — must be marked failed (timed-out), not left pending/undefined",
    );

    assert.equal(
      records[0]?.i9LookupStatus,
      "completed",
      "record 0 i9-lookup settled — must be marked completed",
    );
    assert.equal(
      records[0]?.officialSigner,
      "Smith, John",
      "record 0 must carry the enriched officialSigner from i9-lookup",
    );
  });

  it("propagates infrastructure child-watch failures instead of partializing them", async () => {
    watchControl.failureKind = "infrastructure";
    vi.resetModules();
    try {
      const { verifyOcrFormSpec } = await import(
        "@hr-automation/workflows/forms/verify"
      );
      const records: VerifyPreviewRecord[] = [{
        formKind: "oath",
        sourcePage: 1,
        printedName: privateValue("name:17a6fb0c3906628f"),
        employeeId: "",
        paperEmploymentDate: null,
        paperDateSigned: null,
        employeeSigned: true,
        officerSigned: true,
        paperOfficialName: null,
        documentType: "expected",
        originallyMissing: [],
        notes: [],
        name: privateValue("name:17a6fb0c3906628f"),
        matchState: "extracted",
        selected: true,
        warnings: [],
        checks: [],
      }];

      assert.ok(typeof verifyOcrFormSpec.enrichRecords === "function");
      await assert.rejects(
        verifyOcrFormSpec.enrichRecords({
          records,
          runId: "ocr-run-infra",
          sessionId: "session-infra",
          trackerDir: "unused",
          date: "2026-06-17",
          parentSubject: undefined,
          rootTracePrefix: "vf-101010",
          runOptions: undefined,
          emitProgress: () => {},
        }),
        (error: unknown) => error instanceof Error && error.name === "ChildWatchError",
      );
    } finally {
      watchControl.failureKind = "timeout";
    }
  });
});

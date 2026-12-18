import type { VerifyPreviewRecord } from "@hr-automation/workflows/forms/verify";
import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it, vi } from "vitest";
import assert from "node:assert/strict";

const mocks = vi.hoisted(() => ({
  cascadeCalls: [] as Array<{ parentRunId: string }>,
  abortRequested: true,
}));

vi.mock("@hr-automation/runtime/delegate", () => ({
  delegateToAllImpl: vi.fn(async (opts: { inputs: unknown[]; deriveItemId: (i: unknown) => string }) =>
    opts.inputs.map((input, index) => ({ itemId: opts.deriveItemId(input), runId: `child-run-${index + 1}` })),
  ),
}));

vi.mock("@hr-automation/services/ocr/prepare-abort", () => ({
  isOcrPrepareAbortRequested: vi.fn(() => mocks.abortRequested),
  isOperatorDiscardAbortError: (err: unknown) =>
    err instanceof Error && err.name === "OcrPrepareOperatorDiscardAbort",
}));

vi.mock("@hr-automation/runtime/watch-child-runs", () => ({
  watchChildRuns: vi.fn(async (opts: { shouldAbort?: () => boolean }) => {
    if (opts.shouldAbort?.()) {
      const err = new Error("operator discarded OCR prep");
      err.name = "OcrPrepareOperatorDiscardAbort";
      throw err;
    }
    return [];
  }),
}));

vi.mock("@hr-automation/tracker/tasks/store", () => ({
  openTaskStore: vi.fn(() => ({ db: {} })),
  cancelQueuedChildTasksForParentRun: vi.fn(
    (_store: unknown, input: { parentRunId: string }) => {
      mocks.cascadeCalls.push({ parentRunId: input.parentRunId });
      return 1;
    },
  ),
}));

describe("verifyOcrFormSpec.enrichRecords cancel cascade", () => {
  it("cascade-cancels queued children on a mid-enrichment operator cancel, then rethrows", async () => {
    vi.resetModules();
    mocks.cascadeCalls.length = 0;
    mocks.abortRequested = true;
    const { verifyOcrFormSpec } = await import(
      "@hr-automation/workflows/forms/verify"
    );

    const records: VerifyPreviewRecord[] = [
      {
        formKind: "oath",
        sourcePage: 1,
        printedName: privateValue("name:17a6fb0c3906628f"),
        employeeId: "",
        employeeSigned: true,
        officerSigned: false,
        documentType: "expected",
        originallyMissing: [],
        notes: [],
        name: privateValue("name:17a6fb0c3906628f"),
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
        runId: "ocr-run-cancel",
        sessionId: "session-cancel",
        trackerDir: "unused",
        date: "2026-06-11",
        parentSubject: undefined,
        rootTracePrefix: "vf-101010",
        runOptions: undefined,
        emitProgress: () => {},
      });
    } catch (err) {
      threw = err;
    }

    assert.ok(threw, "enrichRecords must rethrow the discard-abort error on cancel");
    assert.equal((threw as Error).name, "OcrPrepareOperatorDiscardAbort");
    assert.ok(
      mocks.cascadeCalls.length >= 1,
      "cascade-cancel must run on a mid-enrichment cancel",
    );
    assert.equal(
      mocks.cascadeCalls[0]?.parentRunId,
      "ocr-run-cancel",
      "cascade-cancel targets the prep run's children",
    );
  });
});

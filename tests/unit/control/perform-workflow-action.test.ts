/**
 * Unit tests for src/control/actions/perform-workflow-action.ts
 *
 * Covers the action dispatcher: routing cancel/retry/delete/bump to the right
 * handler per target status; rejections for invalid action/scope/source combos.
 *
 * Strategy: mock the low-level ops handlers and resolveActionTargets so we can
 * assert the correct handler is called with the expected arguments without
 * requiring a real filesystem or SQLite DB.
 */
import { describe, it, vi, beforeEach } from "vitest";
import assert from "node:assert/strict";

// ---------------------------------------------------------------------------
// Mocks — declared before imports so vi.mock hoisting works.
//
// ---------------------------------------------------------------------------

const mockCancelQueuedFn = vi.fn().mockResolvedValue({ ok: true });
const mockCancelRunningFn = vi.fn().mockResolvedValue({ ok: true });
const mockReEnqueueFn = vi.fn().mockResolvedValue({ ok: true });
const mockDeleteFn = vi.fn().mockReturnValue({ ok: true });
const mockBumpFn = vi.fn().mockResolvedValue({ ok: true });

vi.mock("@hr-automation/runtime/control/cancel", () => ({
  buildCancelQueuedHandler: () => mockCancelQueuedFn,
  buildCancelRunningHandler: () => mockCancelRunningFn,
}));
vi.mock("@hr-automation/operations/control/ops", () => ({
  buildEntryReEnqueueHandler: () => mockReEnqueueFn,
}));
vi.mock("@hr-automation/runtime/control/delete", () => ({
  buildDeleteEntryHandler: () => mockDeleteFn,
}));
vi.mock("@hr-automation/runtime/control/queue", () => ({
  buildQueueBumpHandler: () => mockBumpFn,
}));

vi.mock("@hr-automation/operations/control/ocr/discard", () => ({
  buildOcrDiscardHandler: () => vi.fn().mockResolvedValue({ kind: "completed", value: { ok: true } }),
}));

vi.mock("@hr-automation/operations/control/actions/resolve-targets", () => ({
  resolveActionTargets: vi.fn(),
}));

// Descendant tree-cancel path (cancelResolvedTarget's task-not-found branch)
// reads a prior tracker row before falling through to cancelTarget. Mock it
// to "no prior row" so those tests exercise cancelDescendantTargets directly
// without a real SQLite/tracker dir.
vi.mock("@hr-automation/tracker/emit-inherited", () => ({
  findInheritedPriorEntry: vi.fn().mockReturnValue(null),
}));

vi.mock("@hr-automation/runtime/control/shared", () => ({
  openControlStores: vi.fn().mockReturnValue({ taskStore: { db: undefined }, workerStore: {} }),
  emitDashboardCancelTrackerRow: vi.fn(),
}));

// Import after mocks so the mocked versions are used
import { performWorkflowAction } from "@hr-automation/operations/control/actions/perform-workflow-action";
import { resolveActionTargets } from "@hr-automation/operations/control/actions/resolve-targets";

const mockedResolveTargets = vi.mocked(resolveActionTargets);

const DEPS = { dir: "/tmp/fake-tracker" };

function makeRequest(
  overrides: Partial<Parameters<typeof performWorkflowAction>[0]>,
): Parameters<typeof performWorkflowAction>[0] {
  return {
    action: "cancel",
    scope: "row",
    source: "queue-panel",
    workflowId: "work-study",
    targets: [{ workflowId: "work-study", id: "item-1", date: "2026-06-02" }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Default: resolveActionTargets returns a healthy target set
  mockedResolveTargets.mockReturnValue({
    ok: true,
    targets: [
      {
        workflow: "work-study",
        id: "item-1",
        runId: "run-a",
        date: "2026-06-02",
        status: "pending" as const,
      },
    ],
  });
});

describe("performWorkflowAction — request-level rejections", () => {
  it("rejects stop-daemon action with a descriptive error", async () => {
    const result = await performWorkflowAction(
      makeRequest({ action: "stop-daemon" as never }),
      DEPS,
    );
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /stop-daemon is operational control/);
    assert.equal(result.count, 0);
  });

  it("rejects source: daemon with a descriptive error", async () => {
    const result = await performWorkflowAction(
      makeRequest({ source: "daemon" as never }),
      DEPS,
    );
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /daemon is not a workflow action source/);
  });

  it("rejects scope: daemon with a descriptive error", async () => {
    const result = await performWorkflowAction(
      makeRequest({ scope: "daemon" as never }),
      DEPS,
    );
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /daemon scope is operational control/);
  });

  it("rejects bump action with scope other than row", async () => {
    const result = await performWorkflowAction(
      makeRequest({ action: "bump", scope: "group" }),
      DEPS,
    );
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /bump is only valid for scope: row/);
  });

  it("rejects an unsupported action string", async () => {
    const result = await performWorkflowAction(
      makeRequest({ action: "teleport" as never }),
      DEPS,
    );
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /unsupported action/);
  });
});

describe("performWorkflowAction — resolveActionTargets failure", () => {
  it("returns ok:false when resolveActionTargets fails", async () => {
    mockedResolveTargets.mockReturnValueOnce({ ok: false, error: "target resolution failed" });

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /target resolution failed/);
  });
});

describe("performWorkflowAction — cancel action routing", () => {
  it("routes a queued target to cancelQueuedHandler", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [{ workflow: "work-study", id: "item-1", runId: "run-a", date: "2026-06-02", status: "pending" }],
    });

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(result.ok, true);
    assert.equal(mockCancelQueuedFn.mock.calls.length, 1);
    assert.equal(mockCancelRunningFn.mock.calls.length, 0);
    const callArg = mockCancelQueuedFn.mock.calls[0]?.[0] as { workflow: string; id: string };
    assert.equal(callArg.workflow, "work-study");
    assert.equal(callArg.id, "item-1");
  });

  it("routes a running target to cancelRunningHandler", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [{ workflow: "work-study", id: "item-1", runId: "run-a", date: "2026-06-02", status: "running" }],
    });

    await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(mockCancelRunningFn.mock.calls.length, 1);
    assert.equal(mockCancelQueuedFn.mock.calls.length, 0);
    const callArg = mockCancelRunningFn.mock.calls[0]?.[0] as { workflow: string; id: string; runId: string };
    assert.equal(callArg.runId, "run-a");
  });

  it("fails a running target cancel when runId is missing", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [{ workflow: "work-study", id: "item-1", date: "2026-06-02", status: "running" }],
    });

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(result.ok, false);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0]?.error ?? "", /runId is required/);
  });

  it("falls back to the running handler when the queued cancel 409s (stale queued status, E2E-008)", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [{ workflow: "oath-upload", id: "sess-1", runId: "run-a", date: "2026-06-11", status: "pending" }],
    });
    mockCancelQueuedFn.mockResolvedValueOnce({
      ok: false,
      error: "item already claimed by a daemon — use cancel running",
      status: 409,
      code: "wrong-state",
    });

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(result.ok, true);
    assert.equal(mockCancelQueuedFn.mock.calls.length, 1);
    assert.equal(mockCancelRunningFn.mock.calls.length, 1);
    const callArg = mockCancelRunningFn.mock.calls[0]?.[0] as { runId: string };
    assert.equal(callArg.runId, "run-a");
  });

  it("falls back to the queued handler when the running cancel 409s (stale running status, E2E-008)", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [{ workflow: "oath-upload", id: "sess-1", runId: "run-a", date: "2026-06-11", status: "running" }],
    });
    mockCancelRunningFn.mockResolvedValueOnce({
      ok: false,
      error: "item is queued — use cancel queued",
      status: 409,
      code: "wrong-state",
    });

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(result.ok, true);
    assert.equal(mockCancelRunningFn.mock.calls.length, 1);
    assert.equal(mockCancelQueuedFn.mock.calls.length, 1);
  });

  it("does not mask a non-409 cancel failure with the fallback", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [{ workflow: "oath-upload", id: "sess-1", runId: "run-a", date: "2026-06-11", status: "pending" }],
    });
    mockCancelQueuedFn.mockResolvedValueOnce({
      ok: false,
      error: "item is already done",
      status: 410,
    });

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(result.ok, false);
    assert.equal(mockCancelRunningFn.mock.calls.length, 0);
    assert.match(result.errors[0]?.error ?? "", /already done/);
  });

  it("keeps a non-redirectable 409 (waiting_dependencies) instead of bouncing into a circular fallback", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [{ workflow: "oath-upload", id: "sess-1", runId: "run-a", date: "2026-06-11", status: "running" }],
    });
    // The running handler reports the ACCURATE state without code: "wrong-state"
    // — falling back to the queued handler would produce a circular
    // "item is queued — use cancel queued" for a dependency-parked task.
    mockCancelRunningFn.mockResolvedValueOnce({
      ok: false,
      error: "cannot cancel item in state waiting_dependencies",
      status: 409,
    });

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(result.ok, false);
    assert.equal(mockCancelQueuedFn.mock.calls.length, 0);
    assert.match(result.errors[0]?.error ?? "", /waiting_dependencies/);
  });
});

describe("performWorkflowAction — descendant tree-cancel (fail loud on partial cancel)", () => {
  it("reports ok with cancelledDescendants count when ALL descendants cancel", async () => {
    mockedResolveTargets
      .mockReturnValueOnce({
        ok: true,
        targets: [
          { workflow: "oath-signature", id: "coord-1", runId: "run-root", date: "2026-07-01", status: "pending" },
        ],
      })
      .mockReturnValueOnce({
        ok: true,
        targets: [
          { workflow: "oath-signature", id: "child-1", runId: "run-child-1", date: "2026-07-01", status: "pending" },
          { workflow: "oath-signature", id: "child-2", runId: "run-child-2", date: "2026-07-01", status: "pending" },
        ],
      });
    mockCancelQueuedFn
      .mockResolvedValueOnce({ ok: false, error: "task not found in SQLite control store" }) // root
      .mockResolvedValueOnce({ ok: true }) // child-1
      .mockResolvedValueOnce({ ok: true }); // child-2

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(result.ok, true);
    assert.equal(result.results[0]?.detail?.cancelledDescendants, 2);
  });

  it("fails loud and names the still-live descendant when only SOME cancel (does not silently drop the failure)", async () => {
    mockedResolveTargets
      .mockReturnValueOnce({
        ok: true,
        targets: [
          { workflow: "oath-signature", id: "coord-1", runId: "run-root", date: "2026-07-01", status: "pending" },
        ],
      })
      .mockReturnValueOnce({
        ok: true,
        targets: [
          { workflow: "oath-signature", id: "child-1", runId: "run-child-1", date: "2026-07-01", status: "pending" },
          { workflow: "oath-signature", id: "child-2", runId: "run-child-2", date: "2026-07-01", status: "pending" },
        ],
      });
    mockCancelQueuedFn
      .mockResolvedValueOnce({ ok: false, error: "task not found in SQLite control store" }) // root
      .mockResolvedValueOnce({ ok: true }) // child-1 cancels
      .mockResolvedValueOnce({ ok: false, error: "browser crashed", status: 500 }); // child-2 stays live

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);

    assert.equal(result.ok, false);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0]?.error ?? "", /1\/2 descendants failed to cancel/);
    assert.match(result.errors[0]?.error ?? "", /child-2/);
    assert.match(result.errors[0]?.error ?? "", /run-child-2/);
  });
});

describe("performWorkflowAction — retry action routing", () => {
  it("calls buildEntryReEnqueueHandler for a retry action", async () => {
    const result = await performWorkflowAction(makeRequest({ action: "retry" }), DEPS);

    assert.equal(result.ok, true);
    assert.equal(mockReEnqueueFn.mock.calls.length, 1);
    const callArg = mockReEnqueueFn.mock.calls[0]?.[0] as { workflow: string; id: string };
    assert.equal(callArg.workflow, "work-study");
    assert.equal(callArg.id, "item-1");
  });

  it("passes parentRunId to the retry handler when provided", async () => {
    await performWorkflowAction(
      makeRequest({ action: "retry", parentRunId: "batch-run-xyz" }),
      DEPS,
    );

    const callArg = mockReEnqueueFn.mock.calls[0]?.[0] as { parentRunId?: string };
    assert.equal(callArg.parentRunId, "batch-run-xyz");
  });
});

describe("performWorkflowAction — delete action routing", () => {
  it("calls buildDeleteEntryHandler with workflow/id/date for a delete action", async () => {
    const result = await performWorkflowAction(makeRequest({ action: "delete" }), DEPS);

    assert.equal(result.ok, true);
    assert.equal(mockDeleteFn.mock.calls.length, 1);
    const callArg = mockDeleteFn.mock.calls[0]?.[0] as { workflow: string; id: string; date: string };
    assert.equal(callArg.workflow, "work-study");
    assert.equal(callArg.id, "item-1");
    assert.equal(callArg.date, "2026-06-02");
  });

  it("fails the target when date is missing from the resolved target", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [{ workflow: "work-study", id: "item-1", runId: "run-a" }], // no date
    });

    const result = await performWorkflowAction(makeRequest({ action: "delete" }), DEPS);

    assert.equal(result.ok, false);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0]?.error ?? "", /date is required/);
  });
});

describe("performWorkflowAction — bump action routing", () => {
  it("calls buildQueueBumpHandler for a bump action with scope row", async () => {
    const result = await performWorkflowAction(
      makeRequest({ action: "bump", scope: "row" }),
      DEPS,
    );

    assert.equal(result.ok, true);
    assert.equal(mockBumpFn.mock.calls.length, 1);
    const callArg = mockBumpFn.mock.calls[0]?.[0] as { workflow: string; id: string };
    assert.equal(callArg.workflow, "work-study");
    assert.equal(callArg.id, "item-1");
  });
});

describe("performWorkflowAction — result shape", () => {
  it("returns count of successful targets", async () => {
    mockedResolveTargets.mockReturnValueOnce({
      ok: true,
      targets: [
        { workflow: "work-study", id: "item-1", runId: "run-a", date: "2026-06-02", status: "pending" },
        { workflow: "work-study", id: "item-2", runId: "run-b", date: "2026-06-02", status: "pending" },
      ],
    });

    const result = await performWorkflowAction(makeRequest({ action: "cancel" }), DEPS);
    assert.equal(result.count, 2);
    assert.equal(result.errors.length, 0);
    assert.equal(result.ok, true);
  });

  it("includes action and scope in the result", async () => {
    const result = await performWorkflowAction(
      makeRequest({ action: "retry", scope: "group" }),
      DEPS,
    );
    assert.equal(result.action, "retry");
    assert.equal(result.scope, "group");
  });
});

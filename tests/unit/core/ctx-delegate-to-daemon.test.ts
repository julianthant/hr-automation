import { describe, test, beforeEach, afterEach, vi } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { rowFilePath } from "@hr-automation/tracker/paths";

vi.resetModules();

vi.mock("@hr-automation/workflows/catalog", () => ({
  listWorkflowNames: vi.fn(() => ["daemon-test-child"]),
  loadWorkflow: vi.fn().mockResolvedValue(null),
  WORKFLOW_LOADERS: {},
}));

vi.mock("@hr-automation/runtime/daemon/client", () => ({
  ensureDaemonsAndEnqueue: vi.fn(),
}));

vi.mock("@hr-automation/runtime/watch-child-runs", () => ({
  watchChildRuns: vi.fn(),
}));

interface TrackerLine {
  workflow: string;
  id: string;
  runId?: string;
  parentRunId?: string;
  status: string;
  data?: Record<string, unknown>;
  input?: unknown;
}

function readWorkflowLines(trackerDir: string, workflow: string, dateStr: string): TrackerLine[] {
  const file = rowFilePath(workflow, dateStr, trackerDir);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as TrackerLine);
}

function buildEnqueueMock(
  items: Array<{ itemId: string; runId: string }>,
): (...args: unknown[]) => Promise<unknown> {
  return vi.fn(async (_wf, inputs, _flags, opts) => {
    const { onPreEmitPending } = opts as {
      onPreEmitPending?: (
        input: unknown,
        runId: string,
        parentRunId: string | undefined,
        itemId: string,
      ) => void;
    };
    if (onPreEmitPending) {
      for (let i = 0; i < (inputs as unknown[]).length; i++) {
        const { itemId, runId } = items[i];
        onPreEmitPending((inputs as unknown[])[i], runId, undefined, itemId);
      }
    }
    return { ok: true, enqueued: (inputs as unknown[]).length };
  });
}

let trackerDir: string;
let dateStr: string;

beforeEach(async () => {
  trackerDir = mkdtempSync(join(tmpdir(), "daemon-delegate-"));
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
});

afterEach(() => {
  if (trackerDir && existsSync(trackerDir)) rmSync(trackerDir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe("dispatchToDaemonAndWait — daemon-dispatch path of delegateToAll (Finding #15)", () => {
  test("calls ensureDaemonsAndEnqueue and watchChildRuns; returns results in INPUT order", async () => {
    const { defineWorkflow } = await import("@hr-automation/workflows/registration");
    const { delegateToAllImpl } = await import("@hr-automation/runtime/delegate");
    const clientMod = await import("@hr-automation/runtime/daemon/client");
    const watchMod = await import("@hr-automation/runtime/watch-child-runs");

    const ensureDaemonsAndEnqueue = clientMod.ensureDaemonsAndEnqueue as ReturnType<typeof vi.fn>;
    const watchChildRuns = watchMod.watchChildRuns as ReturnType<typeof vi.fn>;

    const child = defineWorkflow({
      name: "daemon-test-child",
      archetype: "single",
      systems: [],
      authSteps: false,
      steps: ["work"] as const,
      schema: z.object({ payload: z.string() }),
      detailFields: [{ key: "payload", label: "Payload" }],
      getName: (d) => d.payload ?? "",
      getId: (d) => d.payload ?? "",
      handler: async () => {},
    });

    const items = [
      { itemId: "item-A", runId: "run-A" },
      { itemId: "item-B", runId: "run-B" },
      { itemId: "item-C", runId: "run-C" },
    ];
    ensureDaemonsAndEnqueue.mockImplementation(buildEnqueueMock(items));

    watchChildRuns.mockResolvedValue([
      { workflow: "daemon-test-child", itemId: "item-C", runId: "run-C", status: "done", data: { payload: "C" } },
      { workflow: "daemon-test-child", itemId: "item-A", runId: "run-A", status: "done", data: { payload: "A" } },
      { workflow: "daemon-test-child", itemId: "item-B", runId: "run-B", status: "failed", error: "b failed" },
    ]);

    const results = await delegateToAllImpl({
      parentRunId: "parent-run-x",
      trackerDir,
      child,
      inputs: [{ payload: "A" }, { payload: "B" }, { payload: "C" }],
      fireAndForget: false,
    });

    assert.equal(ensureDaemonsAndEnqueue.mock.calls.length, 1, "ensureDaemonsAndEnqueue called once");
    const [, enqueuedInputs] = ensureDaemonsAndEnqueue.mock.calls[0] as [unknown, unknown[]];
    assert.equal(enqueuedInputs.length, 3, "all 3 inputs passed to ensureDaemonsAndEnqueue");

    assert.equal(watchChildRuns.mock.calls.length, 1, "watchChildRuns called once");

    assert.equal(results.length, 3);
    assert.equal(results[0].itemId, "item-A", "first result is item-A (input order preserved)");
    assert.equal(results[0].runId, "run-A");
    assert.equal(results[0].status, "done");

    assert.equal(results[1].itemId, "item-B", "second result is item-B (input order preserved)");
    assert.equal(results[1].runId, "run-B");
    assert.equal(results[1].status, "failed");
    assert.equal(results[1].error?.message, "b failed");

    assert.equal(results[2].itemId, "item-C", "third result is item-C (input order preserved)");
    assert.equal(results[2].runId, "run-C");
    assert.equal(results[2].status, "done");

    const lines = readWorkflowLines(trackerDir, "daemon-test-child", dateStr);
    const pending = lines.filter((l) => l.status === "pending");
    assert.equal(pending.length, 3, "one pending row emitted per child via onPreEmitPending (Contract 1)");

    for (const { itemId, runId } of items) {
      const row = pending.find((l) => l.id === itemId);
      assert.ok(row, `pending row for ${itemId} must exist`);
      assert.equal(row!.runId, runId, `pending row for ${itemId} carries assigned runId`);
      assert.equal(
        (row!.data as { archetype?: string }).archetype,
        "single",
        `pending row for ${itemId} carries archetype=single`,
      );
    }
  });

  test("fire-and-forget: ensureDaemonsAndEnqueue is called but watchChildRuns is NOT; results carry daemon runIds", async () => {
    const { defineWorkflow } = await import("@hr-automation/workflows/registration");
    const { delegateToAllImpl } = await import("@hr-automation/runtime/delegate");
    const clientMod = await import("@hr-automation/runtime/daemon/client");
    const watchMod = await import("@hr-automation/runtime/watch-child-runs");

    const ensureDaemonsAndEnqueue = clientMod.ensureDaemonsAndEnqueue as ReturnType<typeof vi.fn>;
    const watchChildRuns = watchMod.watchChildRuns as ReturnType<typeof vi.fn>;

    const child = defineWorkflow({
      name: "daemon-test-child",
      archetype: "single",
      systems: [],
      authSteps: false,
      steps: ["work"] as const,
      schema: z.object({ payload: z.string() }),
      detailFields: [{ key: "payload", label: "Payload" }],
      getName: (d) => d.payload ?? "",
      getId: (d) => d.payload ?? "",
      handler: async () => {},
    });

    const items = [
      { itemId: "faf-A", runId: "faf-run-A" },
      { itemId: "faf-B", runId: "faf-run-B" },
    ];
    ensureDaemonsAndEnqueue.mockImplementation(buildEnqueueMock(items));

    const results = await delegateToAllImpl({
      parentRunId: "parent-faf",
      trackerDir,
      child,
      inputs: [{ payload: "X" }, { payload: "Y" }],
      fireAndForget: true,
    });

    assert.equal(ensureDaemonsAndEnqueue.mock.calls.length, 1, "ensureDaemonsAndEnqueue called");

    assert.equal(watchChildRuns.mock.calls.length, 0, "watchChildRuns must NOT be called for fireAndForget");

    assert.equal(results.length, 2);
    assert.equal(results[0].status, "pending", "fireAndForget returns pending immediately");
    assert.equal(results[0].runId, "faf-run-A", "fire-and-forget result carries daemon-assigned runId (not '')");
    assert.notEqual(results[0].runId, "", "runId must not be empty string");
    assert.equal(results[1].status, "pending");
    assert.equal(results[1].runId, "faf-run-B");
    assert.notEqual(results[1].runId, "");
  });

  test("daemon delegation stamps a natural batch child as batch when it has a parent", async () => {
    const { defineWorkflow } = await import("@hr-automation/workflows/registration");
    const { delegateToAllImpl } = await import("@hr-automation/runtime/delegate");
    const clientMod = await import("@hr-automation/runtime/daemon/client");
    const watchMod = await import("@hr-automation/runtime/watch-child-runs");

    const ensureDaemonsAndEnqueue = clientMod.ensureDaemonsAndEnqueue as ReturnType<typeof vi.fn>;
    const watchChildRuns = watchMod.watchChildRuns as ReturnType<typeof vi.fn>;

    const child = defineWorkflow({
      name: "daemon-test-child",
      archetype: "operation",
      systems: [],
      authSteps: false,
      steps: ["work"] as const,
      schema: z.object({ pdfOriginalName: z.string(), sessionId: z.string() }),
      detailFields: [{ key: "pdfOriginalName", label: "PDF" }],
      initialData: (input) => ({
        pdfOriginalName: input.pdfOriginalName,
        sessionId: input.sessionId,
      }),
      getName: (d) => d.pdfOriginalName ?? "",
      getId: (d) => d.sessionId ?? "",
      handler: async () => {},
    });

    const items = [{ itemId: "oath-session-1", runId: "oath-pdf-run-1" }];
    ensureDaemonsAndEnqueue.mockImplementation(buildEnqueueMock(items));
    watchChildRuns.mockResolvedValue([
      { workflow: "daemon-test-child", itemId: "oath-session-1", runId: "oath-pdf-run-1", status: "done" },
    ]);

    await delegateToAllImpl({
      parentRunId: "oath-upload-run-1",
      trackerDir,
      child,
      inputs: [{ pdfOriginalName: "upload-packet.pdf", sessionId: "oath-session-1" }],
      fireAndForget: false,
    });

    const [, queuedInputs] = ensureDaemonsAndEnqueue.mock.calls[0] as [unknown, unknown[]];
    assert.deepEqual(queuedInputs[0], {
      pdfOriginalName: "upload-packet.pdf",
      sessionId: "oath-session-1",
    });

    const lines = readWorkflowLines(trackerDir, "daemon-test-child", dateStr);
    const pending = lines.find((l) => l.status === "pending" && l.id === "oath-session-1");
    assert.ok(pending, "expected pre-emitted delegated batch child row");
    assert.equal((pending!.data as { archetype?: string }).archetype, "operation");
    assert.equal((pending!.data as { pdfOriginalName?: string }).pdfOriginalName, "upload-packet.pdf");
  });

  test("forwards daemonFlags to ensureDaemonsAndEnqueue (OCR worker-count escape hatch)", async () => {
    const { defineWorkflow } = await import("@hr-automation/workflows/registration");
    const { delegateToAllImpl } = await import("@hr-automation/runtime/delegate");
    const clientMod = await import("@hr-automation/runtime/daemon/client");
    const watchMod = await import("@hr-automation/runtime/watch-child-runs");

    const ensureDaemonsAndEnqueue = clientMod.ensureDaemonsAndEnqueue as ReturnType<typeof vi.fn>;
    const watchChildRuns = watchMod.watchChildRuns as ReturnType<typeof vi.fn>;

    const child = defineWorkflow({
      name: "daemon-test-child",
      archetype: "single",
      systems: [],
      authSteps: false,
      steps: ["work"] as const,
      schema: z.object({ payload: z.string() }),
      detailFields: [{ key: "payload", label: "Payload" }],
      getName: (d) => d.payload ?? "",
      getId: (d) => d.payload ?? "",
      handler: async () => {},
    });

    const items = [{ itemId: "flag-A", runId: "flag-run-A" }];
    ensureDaemonsAndEnqueue.mockImplementation(buildEnqueueMock(items));
    watchChildRuns.mockResolvedValue([
      { workflow: "daemon-test-child", itemId: "flag-A", runId: "flag-run-A", status: "done" },
    ]);

    await delegateToAllImpl({
      parentRunId: "parent-flags",
      trackerDir,
      child,
      inputs: [{ payload: "A" }],
      fireAndForget: false,
      daemonFlags: { parallel: 4 },
    });

    const [, , flags] = ensureDaemonsAndEnqueue.mock.calls[0] as [unknown, unknown, unknown];
    assert.deepEqual(flags, { parallel: 4 }, "daemonFlags forwarded as the spawn-flags argument");
  });

  test("omits daemonFlags → ensureDaemonsAndEnqueue gets {} (default reuse-or-spawn-one)", async () => {
    const { defineWorkflow } = await import("@hr-automation/workflows/registration");
    const { delegateToAllImpl } = await import("@hr-automation/runtime/delegate");
    const clientMod = await import("@hr-automation/runtime/daemon/client");
    const watchMod = await import("@hr-automation/runtime/watch-child-runs");

    const ensureDaemonsAndEnqueue = clientMod.ensureDaemonsAndEnqueue as ReturnType<typeof vi.fn>;
    const watchChildRuns = watchMod.watchChildRuns as ReturnType<typeof vi.fn>;

    const child = defineWorkflow({
      name: "daemon-test-child",
      archetype: "single",
      systems: [],
      authSteps: false,
      steps: ["work"] as const,
      schema: z.object({ payload: z.string() }),
      detailFields: [{ key: "payload", label: "Payload" }],
      getName: (d) => d.payload ?? "",
      getId: (d) => d.payload ?? "",
      handler: async () => {},
    });

    const items = [{ itemId: "noflag-A", runId: "noflag-run-A" }];
    ensureDaemonsAndEnqueue.mockImplementation(buildEnqueueMock(items));
    watchChildRuns.mockResolvedValue([
      { workflow: "daemon-test-child", itemId: "noflag-A", runId: "noflag-run-A", status: "done" },
    ]);

    await delegateToAllImpl({
      parentRunId: "parent-noflags",
      trackerDir,
      child,
      inputs: [{ payload: "A" }],
      fireAndForget: false,
    });

    const [, , flags] = ensureDaemonsAndEnqueue.mock.calls[0] as [unknown, unknown, unknown];
    assert.deepEqual(flags, {}, "no daemonFlags → default {} flags");
  });

  test("input-order preservation: missing outcome synthesized as failed using expected runId (not empty string)", async () => {
    const { defineWorkflow } = await import("@hr-automation/workflows/registration");
    const { delegateToAllImpl } = await import("@hr-automation/runtime/delegate");
    const clientMod = await import("@hr-automation/runtime/daemon/client");
    const watchMod = await import("@hr-automation/runtime/watch-child-runs");

    const ensureDaemonsAndEnqueue = clientMod.ensureDaemonsAndEnqueue as ReturnType<typeof vi.fn>;
    const watchChildRuns = watchMod.watchChildRuns as ReturnType<typeof vi.fn>;

    const child = defineWorkflow({
      name: "daemon-test-child",
      archetype: "single",
      systems: [],
      authSteps: false,
      steps: ["work"] as const,
      schema: z.object({ payload: z.string() }),
      detailFields: [{ key: "payload", label: "Payload" }],
      getName: (d) => d.payload ?? "",
      getId: (d) => d.payload ?? "",
      handler: async () => {},
    });

    const items = [
      { itemId: "miss-A", runId: "miss-run-A" },
      { itemId: "miss-B", runId: "miss-run-B" },
    ];
    ensureDaemonsAndEnqueue.mockImplementation(buildEnqueueMock(items));

    watchChildRuns.mockResolvedValue([
      { workflow: "daemon-test-child", itemId: "miss-B", runId: "miss-run-B", status: "done" },
    ]);

    const results = await delegateToAllImpl({
      parentRunId: "parent-miss",
      trackerDir,
      child,
      inputs: [{ payload: "A" }, { payload: "B" }],
      fireAndForget: false,
    });

    assert.equal(results.length, 2);

    assert.equal(results[0].itemId, "miss-A", "first result is miss-A (input order)");
    assert.equal(
      results[0].runId,
      "miss-run-A",
      "no-outcome result carries expected runId (not '' — Bug #4 fix on daemon path)",
    );
    assert.notEqual(results[0].runId, "", "runId must not be empty string");
    assert.equal(results[0].status, "failed", "no-outcome result synthesized as failed");

    assert.equal(results[1].itemId, "miss-B", "second result is miss-B (input order)");
    assert.equal(results[1].runId, "miss-run-B");
    assert.equal(results[1].status, "done");
  });
});

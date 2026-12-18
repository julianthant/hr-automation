import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, beforeEach, vi } from "vitest";
import assert from "node:assert/strict";

import { enqueueFromHttp } from "@hr-automation/operations/dispatch";
import { log } from "@hr-automation/tracker/log";

vi.mock("@hr-automation/runtime/daemon/client", () => ({
  ensureDaemonsAndEnqueue: vi.fn().mockResolvedValue({ enqueued: [], daemons: [] }),
}));

async function enqueueMock() {
  const client = await import("@hr-automation/runtime/daemon/client");
  return client.ensureDaemonsAndEnqueue as ReturnType<typeof vi.fn>;
}

function tempTrackerDir(): string {
  return mkdtempSync(join(tmpdir(), "enqueue-dispatch-supersede-"));
}

type PreparedHookOpts = {
  onPreparedItems?: (
    items: Array<{ itemId: string; runId: string; input: unknown }>,
  ) => Promise<void> | void;
};

beforeEach(async () => {
  (await enqueueMock()).mockClear();
});

test("enqueueFromHttp forwards supersedePriorRuns through onPreparedItems with {itemId,runId}", async () => {
  const calls: Array<Array<{ itemId: string; runId: string }>> = [];

  const result = await enqueueFromHttp("separations", [{ docId: "4025" }], {
    trackerDir: tempTrackerDir(),
    supersedePriorRuns: (items) => {
      calls.push(items);
    },
  });
  assert.equal(result.ok, true);

  const mock = await enqueueMock();
  const [, , , opts] = mock.mock.calls[0] as [unknown, unknown[], unknown, PreparedHookOpts];
  assert.equal(typeof opts.onPreparedItems, "function");

  await opts.onPreparedItems?.([
    { itemId: "4025", runId: "run-1", input: { docId: "4025" } },
  ]);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [{ itemId: "4025", runId: "run-1" }]);
});

test("enqueueFromHttp omits onPreparedItems when no supersedePriorRuns is supplied", async () => {
  await enqueueFromHttp("separations", [{ docId: "4025" }], { trackerDir: tempTrackerDir() });

  const mock = await enqueueMock();
  const [, , , opts] = mock.mock.calls[0] as [unknown, unknown, unknown, PreparedHookOpts];
  assert.equal(opts.onPreparedItems, undefined);
});

test("a throwing supersedePriorRuns fails loud and blocks the enqueue (no duplicate run)", async () => {
  const errorSpy = vi.spyOn(log, "error").mockImplementation(() => {});
  try {
    const mock = await enqueueMock();
    mock.mockImplementation(async (_wf, _inputs, _flags, opts: PreparedHookOpts) => {
      await opts.onPreparedItems?.([{ itemId: "4025", runId: "run-1", input: { docId: "4025" } }]);
      return { enqueued: [], daemons: [] };
    });

    const result = await enqueueFromHttp("separations", [{ docId: "4025" }], {
      trackerDir: tempTrackerDir(),
      supersedePriorRuns: () => {
        throw new Error("boom");
      },
    });

    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /supersedePriorRuns failed/);
    assert.match(result.error ?? "", /boom/);
    assert.equal(errorSpy.mock.calls.length, 2);
  } finally {
    errorSpy.mockRestore();
  }
});

test("two concurrent supersede-guarded enqueues for the same workflow serialize (no interleaving)", async () => {
  const events: string[] = [];
  let call = 0;

  const mock = await enqueueMock();
  mock.mockImplementation(async (_wf, _inputs, _flags, opts: PreparedHookOpts) => {
    const n = ++call;
    events.push(`enqueue-${n}:start`);
    await opts.onPreparedItems?.([{ itemId: "4025", runId: `run-${n}`, input: { docId: "4025" } }]);
    await new Promise((r) => setTimeout(r, 50));
    events.push(`enqueue-${n}:done`);
    return { enqueued: [], daemons: [] };
  });

  const dir = tempTrackerDir();
  const supersede = (items: Array<{ itemId: string; runId: string }>) => {
    events.push(`supersede:${items[0]?.runId}`);
  };

  const p1 = enqueueFromHttp("separations", [{ docId: "4025" }], { trackerDir: dir, supersedePriorRuns: supersede });
  while (!events.includes("enqueue-1:start")) {
    await new Promise((r) => setTimeout(r, 1));
  }
  const p2 = enqueueFromHttp("separations", [{ docId: "4025" }], { trackerDir: dir, supersedePriorRuns: supersede });
  const [r1, r2] = await Promise.all([p1, p2]);

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.deepEqual(events, [
    "enqueue-1:start",
    "supersede:run-1",
    "enqueue-1:done",
    "enqueue-2:start",
    "supersede:run-2",
    "enqueue-2:done",
  ]);
});

test("unguarded enqueues (no supersedePriorRuns) do not take the serialization lock", async () => {
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let call = 0;

  const mock = await enqueueMock();
  mock.mockImplementation(async (_wf, _inputs, _flags, opts: PreparedHookOpts) => {
    const n = ++call;
    events.push(`enqueue-${n}:start`);
    if (opts.onPreparedItems) {
      await opts.onPreparedItems([{ itemId: "4025", runId: `run-${n}`, input: { docId: "4025" } }]);
      await gate;
    }
    events.push(`enqueue-${n}:done`);
    return { enqueued: [], daemons: [] };
  });

  const dir = tempTrackerDir();
  const guarded = enqueueFromHttp("separations", [{ docId: "4025" }], {
    trackerDir: dir,
    supersedePriorRuns: () => {},
  });
  await new Promise((r) => setTimeout(r, 5));
  const unguarded = await enqueueFromHttp("separations", [{ docId: "4026" }], { trackerDir: dir });

  assert.equal(unguarded.ok, true);
  assert.ok(
    events.includes("enqueue-2:done") && !events.includes("enqueue-1:done"),
    `unguarded enqueue must complete while the guarded one still holds the lock (events: ${events.join(", ")})`,
  );
  release();
  assert.equal((await guarded).ok, true);
});

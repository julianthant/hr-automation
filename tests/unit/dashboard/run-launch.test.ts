import { createDashboardContext } from "@hr-automation/server/listener";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test, vi } from "vitest";
import { parseRunResponse, type RunResults } from "@hr-automation/contracts/run-launch";
import { Hono } from "hono";
import { openControlDb } from "../../../src/core/control-db.js";
import { createTaskStore } from "../../../src/core/task-store/index.js";
import { enqueueFromHttp } from "../../../src/core/daemon/enqueue-dispatch.js";
import { parseRunEntries } from "@hr-automation/contracts/input-run-registry";
import { registerRunLaunchRoutes } from "../../../apps/server/src/http/routes/run-launch.js";
import { closeStateDbForTests } from "@hr-automation/tracker/state/db";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl";

vi.mock("../../../src/core/daemon/enqueue-dispatch.js", () => ({ enqueueFromHttp: vi.fn() }));
const enqueue = vi.mocked(enqueueFromHttp);
const workflow = "separations";
const target = { workflow, id: "1234", runId: "test-exact-run" };
const draft = { kind: "new", workflow, text: "1234, 1234\n5678", priority: true, dryRun: true, preset: "transactions-only" };
let dir: string;
let app: Hono;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dashboard-runs-"));
  app = new Hono();
  registerRunLaunchRoutes(app, createDashboardContext({ dir, stateDb: openControlDb({ trackerDir: dir }).db }));
  enqueue.mockReset().mockResolvedValue({ ok: true, workflow, enqueued: 1 });
});

afterEach(() => {
  closeStateDbForTests(dir);
  rmSync(dir, { recursive: true, force: true });
});

async function request<K extends keyof RunResults>(path: K, data: unknown) {
  const res = await app.request("/api/runs/" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  return parseRunResponse(path, await res.json());
}

function seed() {
  const db = openControlDb({ trackerDir: dir });
  const store = createTaskStore(db);
  const [task] = store.enqueueTasks({ workflow, inputs: [{ docId: target.id, prefilledData: { ssn: "protected" } }],
    runIds: [target.runId], deriveItemId: row => row.docId });
  store.markTaskFailed({ taskId: task.taskId, attemptId: task.attemptId, error: "fixture" });
  emitTrackerRow({ ...target, timestamp: new Date().toISOString(), status: "failed",
    step: "kronos-search", data: { archetype: "single", docId: "wrong" } }, dir);
  return db.db;
}

test("plan validates without dispatch, pins options, and consumes a double start once", async () => {
  const plan = await request("plan", draft);
  assert.equal(plan.ok, true, plan.error);
  assert.equal(plan.result.count, 2);
  assert.equal(enqueue.mock.calls.length, 0);
  const command = { draft, token: plan.result.token, acknowledged: false };
  assert.equal((await request("start", { ...command, draft: { ...draft, dryRun: false } })).ok, false);
  const [a, b] = await Promise.all([request("start", command), request("start", command)]);
  assert.ok(a.ok && b.ok);
  assert.equal(enqueue.mock.calls.length, 1);
  const [, inputs, opts] = enqueue.mock.calls[0];
  assert.deepEqual(inputs, ["1234", "5678"].map(docId => ({ docId, dryRun: true,
    __runtimeOptions: { preset: "transactions-only", skipSteps: ["kronos-search", "ucpath-job-summary"] } })));
  assert.equal(typeof opts === "object" && opts.priority, 1);
});

test("rerun is bound to immutable input, never exposes protected fields, and requires confirmation", async () => {
  const db = seed();
  db.prepare("UPDATE tasks SET input_json = ?").run(JSON.stringify({ docId: "changed" }));
  const source = await request("source", target);
  assert.ok(source.ok, source.error);
  assert.equal(JSON.stringify(source).includes("protected"), false);
  assert.equal(source.result.outcomes["kronos-search"], "Failed");
  assert.equal((await request("source", { ...target, runId: "missing" })).ok, false);
  const rerun = { kind: "rerun", source: target, version: source.result.version, preset: "full", priority: false };
  const plan = await request("plan", rerun);
  assert.ok(plan.ok, plan.error);
  const command = { draft: rerun, token: plan.result.token };
  assert.equal((await request("start", { ...command, acknowledged: false })).ok, false);
  assert.equal(enqueue.mock.calls.length, 0);
  assert.equal((await request("start", { ...command, acknowledged: true })).ok, true);
  assert.deepEqual(enqueue.mock.calls[0][1], [{ docId: target.id, prefilledData: { ssn: "protected" } }]);
  assert.equal(db.prepare("SELECT 1 FROM task_attempts").all().length, 1);
});

test("source changes and uncertain writes invalidate an already reviewed plan", async () => {
  const db = seed();
  const source = await request("source", target);
  assert.ok(source.ok, source.error);
  const rerun = { kind: "rerun", source: target, version: source.result.version, preset: "full", priority: true };
  const plan = await request("plan", rerun);
  assert.ok(plan.ok, plan.error);
  db.prepare("UPDATE tasks SET control_state='blocked'").run();
  assert.equal((await request("source", target)).ok, false);
  assert.equal((await request("start", { draft: rerun, token: plan.result.token, acknowledged: true })).ok, false);
  assert.equal(enqueue.mock.calls.length, 0);
});

test("invalid modes, unknown presets and injected executable inputs are rejected", async () => {
  for (const patch of [{ preset: "unknown" }, { mode: "other" }, { inputs: [{}] }, { workflow: "ocr" }]) {
    assert.equal((await request("plan", { ...draft, ...patch })).ok, false);
  }
  assert.deepEqual(parseRunEntries("person-lookup", "Example,  Pat; Example, Pat\n10000001", "search").entries,
    ["Example, Pat", "10000001"]);
});

test("an invalid Match record does not echo protected input in the preview or server refusal", async () => {
  const text = "10000001, 01/01/1999";
  assert.throws(() => parseRunEntries("person-lookup", text, "match"), (err: Error) =>
    err.message.includes("Entry 1") && !err.message.includes("1999"));
  const refusal = await request("plan", { ...draft, text, workflow: "person-lookup", mode: "match",
    crmCheck: false, dryRun: false, preset: "full" });
  assert.equal(refusal.ok, false);
  assert.match(refusal.error, /Entry 1/);
  assert.ok(!JSON.stringify(refusal).includes("1999"));
});

test("priority is applied before a worker can claim a task", () => {
  const store = createTaskStore(openControlDb({ trackerDir: dir }));
  for (const priority of [0, 1]) {
    const [task] = store.enqueueTasks({ workflow, inputs: [priority], priority, deriveItemId: n => String(n) });
    assert.equal(task.position, 1);
  }
  assert.equal(store.claimNextTask({ workflow, workerId: "fixture" })?.itemId, "1");
});

test("a planned work-study batch dispatches unique normalized dates with the requested safety flag", async () => {
  const batch = { ...draft, workflow: "work-study", preset: "full", text: "10000001 2/9/2028; 10000001 02/09/2028" };
  const invalid = await request("plan", { ...batch, text: "10000001 2/30/2028" });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /valid calendar date/);
  const plan = await request("plan", batch);
  assert.ok(plan.ok, plan.error);
  assert.equal(plan.result.count, 1);
  assert.equal(enqueue.mock.calls.length, 0);
  const result = await request("start", { draft: batch, token: plan.result.token, acknowledged: false });
  assert.ok(result.ok, result.error);
  assert.deepEqual(enqueue.mock.calls[0][1], [{ emplId: "10000001", effectiveDate: "02/09/2028", dryRun: true }]);
});

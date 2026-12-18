import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { afterEach, test, vi } from "vitest";
import { combineRuns, readMergedRuns, runQuery } from "../../../apps/dashboard/src/components/hooks/useRunsForMergedEntry.js";
import { readScreenshots } from "../../../apps/dashboard/src/components/hooks/useRunScreenshots.js";
import { createDependencies } from "../../../apps/dashboard/src/components/hooks/useTaskDependencies.js";
import { createReadResource } from "../../../apps/dashboard/src/components/hooks/read-resource.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const entry = { workflow: "ocr", id: "input a", runId: "a", timestamp: "01", status: "done" as const };
const sibling = { ...entry, id: "b", runId: "b", timestamp: "02" };
const group = { workflow: "oath-upload", entry, siblings: [sibling], date: "2026-12-15" };

test("run keys ignore live step and status updates but distinguish a new attempt, primary, and day", () => {
  const { key, scope } = runQuery(group);
  assert.ok(key);
  assert.equal(runQuery({ ...group, entry: { ...entry, step: "verify", status: "running" } }).key, key);
  const advanced = runQuery({ ...group, entry: { ...entry, runId: "new" } });
  assert.notEqual(advanced.key, key);
  assert.equal(advanced.scope, scope);
  assert.notEqual(runQuery({ ...group, entry: sibling, siblings: [entry] }).key, key);
  assert.notEqual(runQuery({ ...group, date: "2026-12-16" }).scope, scope);
  assert.equal(runQuery({ ...group, entry: null }).key, null);
});

test("out-of-order runs prefer the primary on hydrate, preserve a manual pick, and advance on a new run", async () => {
  const first = Promise.withResolvers<Response>();
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockReturnValueOnce(first.promise).mockResolvedValueOnce(Response.json([sibling]));
  vi.stubGlobal("fetch", fetcher);
  const signal = new AbortController().signal;
  const pending = readMergedRuns(runQuery(group).key!, signal);
  assert.deepEqual(fetcher.mock.calls[0], ["/api/runs?workflow=ocr&id=input%20a&date=2026-12-15", { signal }]);
  first.resolve(Response.json([entry]));
  const batch = await pending;
  const start = combineRuns(batch, [], "a", "a");
  assert.deepEqual(start.runs.map(r => [r.itemId, r.runId]), [["input a", "a"], ["b", "b"]]);
  assert.equal(start.activeRunId, "a");
  const unchanged = combineRuns(batch, start.runs, "b", "a");
  assert.equal(unchanged.activeRunId, "b");
  assert.equal(unchanged.runs, start.runs);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json([sibling, { ...sibling, runId: "c" }]));
  const next = await readMergedRuns(runQuery(group).key!, signal);
  const advanced = combineRuns(next, start.runs, "a", "a");
  assert.equal(advanced.activeRunId, "c");
  assert.deepEqual(advanced.runs.map(r => r.runId), ["a", "b", "c"]);
  assert.equal(advanced.runsError, true);
  const deleted = combineRuns(next, advanced.runs.slice(1), "b", "a");
  assert.deepEqual(deleted.runs.map(r => r.runId), ["b", "c"]);
  assert.equal(combineRuns(batch, deleted.runs, "b", "a").runsError, false);
});

test("switching dates cancels every pooled read and a stale failure cannot populate the reopened row", async () => {
  const pending = Promise.withResolvers<Response>();
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockReturnValue(pending.promise);
  vi.stubGlobal("fetch", fetcher);
  const history = createReadResource(runQuery(group).key, readMergedRuns);
  history.subscribe(() => assert.fail("late batch"))();
  assert.equal(fetcher.mock.calls.length, 2);
  for (const [, init] of fetcher.mock.calls) assert.ok(init.signal.aborted);
  fetcher.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([]));
  const stop = history.subscribe(() => {});
  pending.reject(new Error("offline"));
  await setImmediate();
  assert.deepEqual(history.peek().data, [{ id: "input a", runs: [] }, { id: "b", runs: [] }]);
  stop();
});

test("the dependency gate starts unknown, never overlaps polls, retains uncertainty and resets per parent", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const pending = Promise.withResolvers<Response>();
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockReturnValueOnce(pending.promise);
  vi.stubGlobal("fetch", fetcher);
  const a = createDependencies("run a");
  const close = a.subscribe(() => {});
  vi.advanceTimersByTime(2400);
  assert.equal(fetcher.mock.calls.length, 1);
  assert.equal(fetcher.mock.calls[0][0], "/api/task-dependencies?parentRunId=run%20a");
  assert.equal(a.peek().unknown, true);
  close();
  assert.ok(fetcher.mock.calls[0][1].signal.aborted);
  const b = createDependencies("other");
  fetcher.mockResolvedValueOnce(Response.json({ ok: true, summary: { pending: 1 } }))
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({ ok: true, summary: null }));
  const stop = b.subscribe(() => {});
  pending.resolve(Response.json({ ok: true }));
  await setImmediate();
  assert.equal(a.peek().unknown, true);
  assert.equal(b.peek().unknown, false);
  vi.advanceTimersByTime(1000);
  await setImmediate();
  assert.equal(b.peek().unknown, true);
  assert.equal(b.peek().summary?.pending, 1);
  vi.advanceTimersByTime(1000);
  await setImmediate();
  assert.deepEqual(b.peek(), { summary: null, children: [], unknown: false });
  stop();
  assert.equal(b.peek().unknown, true);
  assert.equal(vi.getTimerCount(), 0);
});

test("screenshot retries keep ordered chunks and a late read cannot restore the previous attempt", async () => {
  const delayed = Promise.withResolvers<Response>();
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(Response.json([{ files: [{ path: "c02" }, { path: "c01" }] }]));
  vi.stubGlobal("fetch", fetcher);
  const shots = createReadResource({ url: "/api/screenshots?runId=selected" }, readScreenshots);
  shots.subscribe(() => {})();
  const stop = shots.subscribe(() => {});
  await setImmediate();
  assert.ok(shots.peek().error);
  shots.refresh();
  delayed.resolve(Response.json([{ files: [{ path: "wrong" }] }]));
  await setImmediate();
  assert.deepEqual(shots.peek().data?.[0].files.map(file => file.path), ["c01", "c02"]);
  assert.equal(shots.peek().error, undefined);
  stop();
});

import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { afterEach, test, vi } from "vitest";
import { createReadResource } from "../../../apps/dashboard/src/components/hooks/read-resource.js";
import { readDefinitions } from "../../../apps/dashboard/src/lib/workflows-context.js";
import { toast } from "../../../apps/dashboard/src/lib/notify.js";
import { readAccountStatus } from "../../../apps/dashboard/src/components/settings/AccountSettings.js";
import { readFailures, readHistory } from "../../../apps/dashboard/src/components/navigation/NotificationBell.js";
import { searchRuns } from "../../../apps/dashboard/src/components/navigation/SearchBar.js";
import { readCheck } from "../../../apps/dashboard/src/components/run-modal/RunLauncher.js";
import { readDownloadOptions } from "../../../apps/dashboard/src/components/run-modal/SharePointDownloadButton.js";

function requestBody(init: RequestInit): unknown {
  assert.ok(typeof init.body === "string");
  return JSON.parse(init.body) as unknown;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("only a valid registry warms upload caches and reports each set of startup problems once", async () => {
  const warning = vi.spyOn(toast, "warning").mockReturnValue("example");
  const stored = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: stored.get.bind(stored), setItem: stored.set.bind(stored) });
  const checks = [{ name: "one", detail: "Missing synthetic file", passed: false }];
  const delayed = Promise.withResolvers<Response>();
  const url = "/api/workflow-definitions";
  const fetcher = vi.fn(async (path: string) => Response.json(path === "/api/preflight" ? { checks } : []))
    .mockResolvedValueOnce(new Response(null, { status: 500 }));
  vi.stubGlobal("fetch", fetcher);
  const registry = createReadResource(url, readDefinitions);
  const close = registry.subscribe(() => {});
  await setImmediate();
  assert.match(registry.peek().error!.message, /HTTP 500/);
  assert.equal(fetcher.mock.calls.length, 1);
  registry.refresh();
  await setImmediate();
  assert.deepEqual(registry.peek().data, []);
  assert.deepEqual(fetcher.mock.calls.slice(2).map(([path]) => path).sort(),
    ["/api/ocr/forms", "/api/preflight", "/api/rosters"]);
  registry.refresh();
  await setImmediate();
  assert.equal(warning.mock.calls.length, 1);
  assert.equal(warning.mock.calls[0][1]?.description, "Missing synthetic file");
  assert.equal(fetcher.mock.calls.length, 7);
  fetcher.mockResolvedValueOnce(Response.json([])).mockReturnValueOnce(delayed.promise);
  registry.refresh();
  await setImmediate();
  close();
  delayed.resolve(Response.json({ checks: [{ name: "late", passed: false }] }));
  await setImmediate();
  assert.equal(warning.mock.calls.length, 1);
});

test("a missing account source cannot unlock the form or claim a saved account", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ username: "", configured: false, autofill: true }));
  await assert.rejects(readAccountStatus("status", new AbortController().signal), /status unavailable/);
});

test("account status uses only a no-store status request, clears on close, and recovers on reopening", async () => {
  const delayed = Promise.withResolvers<Response>();
  const status = { username: "synthetic", configured: true, autofill: false, source: "windows" };
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(Response.json(status));
  vi.stubGlobal("fetch", fetcher);
  const account = createReadResource("status", readAccountStatus);
  account.subscribe(() => {})();
  const stop = account.subscribe(() => {});
  await setImmediate();
  assert.ok(account.peek().error);
  account.refresh();
  delayed.resolve(Response.json({ ...status, username: "stale" }));
  await setImmediate();
  assert.deepEqual(account.peek().data, status);
  for (const [path, init] of fetcher.mock.calls) {
    assert.equal(path, "/api/account");
    assert.equal(init.method, "POST");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.deepEqual(requestBody(init), { action: "status" });
  }
  stop();
  assert.equal(account.peek().data, undefined);
});

test("inbox reads separate saved state from items and ignore a closed request even after reopening", async () => {
  const stale = Promise.withResolvers<Response>();
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockReturnValueOnce(stale.promise).mockResolvedValueOnce(Response.json([
    { key: "one", state: "unread", item: { title: "stored" } },
    { key: "two", state: "read", item: null },
    { key: "three", state: "dismiss", item: null },
  ]));
  vi.stubGlobal("fetch", fetcher);
  const inbox = createReadResource(true, readHistory);
  const close = inbox.subscribe(() => {});
  await setImmediate();
  close();
  const stop = inbox.subscribe(() => {});
  stale.reject(new Error("obsolete"));
  await setImmediate();
  assert.ok(fetcher.mock.calls[0][1].signal.aborted);
  assert.deepEqual(inbox.peek().data?.items, [{ title: "stored" }]);
  assert.deepEqual(inbox.peek().data?.overrides, new Map([["one", true], ["two", false]]));
  assert.deepEqual(inbox.peek().data?.dismissed, new Set(["three"]));
  assert.equal(inbox.peek().error, undefined);
  stop();
});

test("failed history is distinct from no failures and retry keeps the requested date, total, and run", async () => {
  const row = { id: "id", workflow: "ocr", date: "2026-12-15", runId: "run", error: "synthetic" };
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(Response.json([row]));
  vi.stubGlobal("fetch", fetcher);
  const failures = createReadResource({ date: row.date, total: 3 }, readFailures);
  const stop = failures.subscribe(() => {});
  await setImmediate();
  assert.ok(failures.peek().error);
  failures.refresh();
  await setImmediate();
  assert.equal(fetcher.mock.calls[1][0], "/api/failures?date=2026-12-15");
  assert.equal(failures.peek().data?.total, 3);
  assert.deepEqual(failures.peek().data?.items[0].entityRef, {
    workflow: "ocr", id: "id", runId: "run", date: row.date,
  });
  stop();
});

test("search waits 250 ms, escapes the term, and recovers from an invalid response", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal("fetch", fetcher);
  const search = createReadResource("A & B", searchRuns, 250);
  const stop = search.subscribe(() => {});
  vi.advanceTimersByTime(249);
  assert.equal(fetcher.mock.calls.length, 0);
  vi.advanceTimersByTime(1);
  await setImmediate();
  assert.equal(fetcher.mock.calls[0][0], "/api/search?q=A%20%26%20B&limit=10");
  assert.ok(search.peek().error);
  search.refresh();
  vi.advanceTimersByTime(250);
  await setImmediate();
  assert.deepEqual(search.peek().data, []);
  stop();
});

test("source and plan use the exact selected run and never start it on retry", async () => {
  const target = { workflow: "ocr", id: "item", runId: "selected" };
  const source = { version: "v1", configurable: false, browserMode: "headed", dryRun: true,
    status: "failed", preset: "full", outcomes: {}, values: [] };
  const draft = { kind: "rerun", source: target, version: "v1", priority: false, browserMode: "headed", preset: "full" };
  const plan = { count: 1, token: crypto.randomUUID(), confirmRepeat: true, omitted: [] };
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockResolvedValueOnce(Response.json({ ok: true, result: source }))
    .mockResolvedValueOnce(Response.json({ ok: false, error: "recheck" }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ ok: true, result: plan }));
  vi.stubGlobal("fetch", fetcher);
  const signal = new AbortController().signal;
  assert.deepEqual(await readCheck({ path: "source", payload: target }, signal), source);
  const checks = createReadResource({ path: "plan" as const, payload: draft }, readCheck<"plan">);
  const close = checks.subscribe(() => {});
  await setImmediate();
  assert.equal(checks.peek().error?.message, "recheck");
  checks.refresh();
  await setImmediate();
  assert.deepEqual(checks.peek().data, plan);
  assert.deepEqual(fetcher.mock.calls.map(([url, init]) => [url, requestBody(init)]),
    [["/api/runs/source", target], ["/api/runs/plan", draft], ["/api/runs/plan", draft]]);
  close();
});

test("SharePoint buttons share one list and release it on close without initiating a download", async () => {
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json([{ id: "test", configured: false }]));
  vi.stubGlobal("fetch", fetcher);
  const options = createReadResource("/api/sharepoint-download/list", readDownloadOptions);
  const stop = options.subscribe(() => {});
  await setImmediate();
  assert.ok(options.peek().error);
  stop();
  const first = options.subscribe(() => {});
  const second = options.subscribe(() => {});
  await setImmediate();
  assert.deepEqual(options.peek().data, [{ id: "test", configured: false }]);
  assert.deepEqual(fetcher.mock.calls.map(([url]) => url), Array(2).fill("/api/sharepoint-download/list"));
  first();
  second();
  assert.equal(options.peek().data, undefined);
});

import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { afterEach, test, vi } from "vitest";
import { createCachedResource, createPolledResource } from "../../../apps/dashboard/src/components/hooks/resource-factory.js";
import { createDuoHistory } from "../../../apps/dashboard/src/components/settings/duo-history.js";

function deferredReads<T>() {
  const requests: (PromiseWithResolvers<T> & { signal: AbortSignal })[] = [];
  function fetcher(signal: AbortSignal) {
    const request = { ...Promise.withResolvers<T>(), signal };
    requests.push(request);
    return request.promise;
  }
  return { requests, fetcher };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("only enabled readers own the poll and the last one resets all observers even after a late response", async () => {
  vi.useFakeTimers();
  const { requests, fetcher } = deferredReads<number>();
  const resource = createPolledResource({ fetcher, initial: 0, intervalMs: 100, resetWhenIdle: true });
  const observed: number[] = [];
  const detach = resource.observe(() => observed.push(resource.peek()));
  assert.equal(requests.length, 0);
  const first = resource.subscribe(() => {});
  requests[0].resolve(1);
  await Promise.resolve();
  const second = resource.subscribe(() => {});
  assert.equal(requests.length, 1);
  first();
  vi.advanceTimersByTime(350);
  assert.equal(requests.length, 2);
  second();
  assert.equal(requests[1].signal.aborted, true);
  assert.deepEqual(observed, [1, 0]);
  const reopen = resource.subscribe(() => {});
  requests[1].resolve(2);
  await Promise.resolve();
  vi.advanceTimersByTime(200);
  assert.equal(requests.length, 3);
  requests[2].resolve(3);
  await Promise.resolve();
  assert.deepEqual(observed, [1, 0, 3]);
  detach();
  reopen();
  assert.equal(vi.getTimerCount(), 0);
  assert.deepEqual(observed, [1, 0, 3]);
});

test("a hidden window pauses reads and resumes once with the cached value intact", async () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: true });
  vi.stubGlobal("document", doc);
  const { requests, fetcher } = deferredReads<string>();
  const resource = createPolledResource({ fetcher, initial: "", intervalMs: 100, visibleOnly: true });
  const stop = resource.subscribe(() => {});
  vi.advanceTimersByTime(500);
  assert.equal(requests.length, 0);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  requests[0].resolve("saved");
  await Promise.resolve();
  vi.advanceTimersByTime(100);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.ok(requests[1].signal.aborted);
  vi.advanceTimersByTime(1000);
  assert.equal(requests.length, 2);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests.length, 3);
  requests[1].resolve("old");
  requests[2].reject(new Error("offline"));
  await Promise.resolve();
  assert.equal(resource.peek(), "saved");
  vi.advanceTimersByTime(100);
  resource.dispose();
  assert.ok(requests[3].signal.aborted);
  requests[3].resolve("late");
  await Promise.resolve();
  assert.equal(resource.peek(), "saved");
  assert.equal(getEventListeners(doc, "visibilitychange").length, 0);
  assert.equal(vi.getTimerCount(), 0);
  stop();
});

test("shared prefetch survives reader churn and a superseded failure cannot invalidate a successful retry", async () => {
  const { requests, fetcher } = deferredReads<string>();
  const resource = createCachedResource({ fetcher, fallback: "" });
  const errors: boolean[] = [];
  const values: (string | null)[] = [];
  const detach = resource.subscribeError(() => errors.push(resource.peekError()));
  assert.equal(requests.length, 0);
  resource.prefetch();
  const stop = resource.subscribe(() => assert.fail("stale reader"));
  stop();
  const reopen = resource.subscribe(() => values.push(resource.peek()));
  assert.equal(requests.length, 1);
  requests[0].reject(new Error("offline"));
  await Promise.resolve();
  assert.deepEqual(errors, [true]);
  assert.deepEqual(values, []);
  resource.prefetch();
  resource.refresh();
  assert.ok(requests[1].signal.aborted);
  requests[2].resolve("new");
  await Promise.resolve();
  requests[1].reject(new Error("late"));
  await Promise.resolve();
  resource.refresh();
  requests[3].resolve("new");
  await Promise.resolve();
  assert.deepEqual(values, ["new"]);
  assert.deepEqual(errors, [true, false]);
  detach();
  reopen();
  resource.refresh();
  resource.dispose();
  assert.ok(requests[4].signal.aborted);
  requests[4].resolve("discard");
  await Promise.resolve();
  assert.equal(resource.peek(), "new");
});

test("Duo focus supersedes stale status, reports failure and starts fresh on reopen", async () => {
  const view = new EventTarget();
  vi.stubGlobal("window", view);
  const { requests, fetcher } = deferredReads<Response>();
  vi.stubGlobal("fetch", (path: string, options: RequestInit) => {
    assert.equal(path, "/api/settings");
    assert.equal(options.cache, "no-store");
    assert.ok(options.signal);
    return fetcher(options.signal);
  });
  const history = createDuoHistory();
  const stop = history.subscribe(() => {});
  view.dispatchEvent(new Event("focus"));
  assert.ok(requests[0].signal.aborted);
  requests[1].resolve(Response.json({ duoLastCheck: 42 }));
  requests[0].resolve(Response.json({ duoLastCheck: 9 }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(history.snapshot(), { lastCheck: 42, failed: false });
  view.dispatchEvent(new Event("focus"));
  requests[2].resolve(new Response(null, { status: 503 }));
  await Promise.resolve();
  assert.deepEqual(history.snapshot(), { lastCheck: 42, failed: true });
  view.dispatchEvent(new Event("focus"));
  requests[3].resolve(Response.json({}));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(history.snapshot(), { lastCheck: null, failed: false });
  view.dispatchEvent(new Event("focus"));
  stop();
  assert.equal(getEventListeners(view, "focus").length, 0);
  assert.ok(requests[4].signal.aborted);
  view.dispatchEvent(new Event("focus"));
  const close = history.subscribe(() => {});
  requests[4].resolve(Response.json({ duoLastCheck: 1 }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(history.snapshot(), { failed: false });
  assert.equal(requests.length, 6);
  close();
});

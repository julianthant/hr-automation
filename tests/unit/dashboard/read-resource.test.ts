import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { createReadResource } from "../../../apps/dashboard/src/components/hooks/read-resource.js";

afterEach(() => vi.useRealTimers());

function deferredReads() {
  const requests: (PromiseWithResolvers<string> & { signal: AbortSignal; key: string })[] = [];
  const read = (key: string, signal: AbortSignal) => {
    const request = { ...Promise.withResolvers<string>(), signal, key };
    requests.push(request);
    return request.promise;
  };
  return { requests, read };
}

test("only subscribers start a read and the last unsubscribe discards both data and outstanding work", async () => {
  const { requests, read } = deferredReads();
  const resource = createReadResource("A", read);
  const pending = resource.peek();
  assert.deepEqual(pending, { loading: true });
  assert.equal(requests.length, 0);
  const first = resource.subscribe(() => assert.fail("detached reader"));
  const changed = vi.fn();
  const second = resource.subscribe(changed);
  first();
  assert.equal(requests.length, 1);
  assert.equal(resource.peek(), pending);
  requests[0].resolve("ready");
  await Promise.resolve();
  assert.equal(changed.mock.calls.length, 1);
  assert.deepEqual(resource.peek(), { loading: false, data: "ready" });
  resource.refresh();
  second();
  resource.refresh();
  assert.equal(requests.length, 2);
  assert.ok(requests[1].signal.aborted);
  assert.equal(resource.peek(), pending);
});

test("a reopened key ignores late success and failure and a local save beats an outstanding read", async () => {
  const { requests, read } = deferredReads();
  const a = createReadResource("A", read);
  const b = createReadResource("B", read);
  a.subscribe(() => {})();
  b.subscribe(() => {})();
  const close = a.subscribe(() => {});
  requests[2].reject(new Error("offline"));
  await Promise.resolve();
  assert.equal(a.peek().error?.message, "offline");
  a.refresh();
  assert.equal(a.peek().error, undefined);
  requests[3].resolve("new");
  requests[0].resolve("stale");
  requests[1].reject(new Error("stale"));
  await Promise.resolve();
  assert.deepEqual(a.peek(), { loading: false, data: "new" });
  a.refresh();
  a.replace("saved");
  requests[4].resolve("stale");
  await Promise.resolve();
  assert.equal(a.peek().data, "saved");
  close();
  a.replace("late save");
  assert.equal(a.peek().data, undefined);
});

test("disabled reads stay idle and a superseded debounce expires without issuing a request", () => {
  vi.useFakeTimers();
  const { requests, read } = deferredReads();
  createReadResource(null, read).subscribe(() => {})();
  const stop = createReadResource("ab", read, 250).subscribe(() => {});
  vi.advanceTimersByTime(249);
  stop();
  const close = createReadResource("abc", read, 250).subscribe(() => {});
  vi.advanceTimersByTime(250);
  assert.deepEqual(requests.map(r => r.key), ["abc"]);
  close();
  assert.ok(requests[0].signal.aborted);
  assert.equal(vi.getTimerCount(), 0);
});

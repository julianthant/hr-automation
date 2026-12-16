import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { ttlMemoize } from "../../../src/tracker/dashboard/hono/memo.js";
import { sseResponse } from "../../../src/tracker/dashboard/hono/sse.js";

test("one timer expires idle snapshots without expiring newer keys early", () => {
  vi.useFakeTimers();
  try {
    const cache = ttlMemoize(1000, (id: string) => id, id => ({ id }));
    const first = cache("a");
    vi.advanceTimersByTime(500);
    const second = cache("b");
    assert.equal(vi.getTimerCount(), 1);
    vi.advanceTimersByTime(500);
    assert.equal(cache("b"), second);
    vi.advanceTimersByTime(500);
    assert.equal(vi.getTimerCount(), 0);
    assert.notEqual(cache("a"), first);
    cache.reset();
    assert.equal(vi.getTimerCount(), 0);
  } finally {
    vi.useRealTimers();
  }
});

test("a stalled reader disconnects after eight MiB of queued snapshots and stops the producer once", async () => {
  let push!: (value: string) => void;
  let stops = 0;
  const response = sseResponse(send => {
    push = send;
    return () => { stops++; };
  });
  await Promise.resolve();
  const frame = "x".repeat(256 * 1024);
  for (let i = 0; i < 32; i++) push(frame);
  assert.equal(stops, 0);
  push(frame);
  assert.equal(stops, 1);
  push(frame);
  await response.body!.cancel();
  assert.equal(stops, 1);
});

test("a large initial queue and a second topic reach a reader that keeps up", async () => {
  const response = sseResponse(send => {
    send("x".repeat(8 * 1024 * 1024));
    send("online", "status");
  });
  const reader = response.body!.getReader();
  try {
    const first = await reader.read();
    assert.ok(first.value && first.value.length > 8 * 1024 * 1024);
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'event: status\ndata: "online"\n\n');
  } finally {
    await reader.cancel();
  }
});

import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createEntryList } from "../../src/dashboard/lib/entry-list.ts";
import { ttlMemoize } from "../../src/tracker/dashboard/hono/memo.ts";
import { sseResponse } from "../../src/tracker/dashboard/hono/sse.ts";
import { sidebarCountsFromHistory } from "../../src/tracker/queue-row-count.ts";

const rows = Array.from({ length: 2500 }, (_, index) => ({
  workflow: "separations",
  id: String(index),
  runId: "run-" + index,
  timestamp: new Date(1790000000000 + index * 1000).toISOString(),
  status: index % 5 ? "done" : "pending",
  data: { archetype: "single", queueRowKind: "person", employeeName: "Test " + index },
}));

function time(operation) {
  for (let i = 0; i < 6; i++) operation();
  const samples = Array.from({ length: 31 }, () => {
    const start = performance.now();
    operation();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return { medianMs: +samples[15].toFixed(2), p95Ms: +samples[29].toFixed(2) };
}

function measureUpdates() {
  const list = createEntryList();
  const changed = [...rows];
  changed[0] = { ...rows[0], status: "running" };
  let active = false;
  list.update(rows);
  const result = time(() => {
    active = !active;
    list.update(active ? changed : rows);
  });
  assert.equal(list.update(changed).at(-1).status, "running");
  return result;
}

async function measureStalledStream() {
  let send;
  let stopped = false;
  const response = sseResponse(push => {
    send = push;
    return () => { stopped = true; };
  });
  await Promise.resolve();
  const frame = "x".repeat(256 * 1024);
  let buffered = 0;
  while (!stopped && buffered < 128) {
    send({ frame });
    if (!stopped) buffered++;
  }
  await response.body.cancel();
  return buffered;
}

async function measureCache() {
  const cache = ttlMemoize(300, String, key => rows.map(row => ({ ...row, id: row.id + "-" + key })));
  const heap = () => {
    global.gc();
    return process.memoryUsage().heapUsed;
  };
  const initial = heap();
  for (let i = 0; i < 16; i++) cache(i);
  const loaded = heap();
  await delay(600);
  const expired = heap();
  cache.reset();
  return { loadedMiB: +((loaded - initial) / 1048576).toFixed(2), expiredMiB: +((expired - initial) / 1048576).toFixed(2) };
}

assert.deepEqual(sidebarCountsFromHistory(rows), { total: 2500, queued: 500 });
process.stdout.write(JSON.stringify({
  rows: rows.length,
  sidebar: time(() => sidebarCountsFromHistory(rows)),
  update: measureUpdates(),
  stalledFrames: await measureStalledStream(),
  cache: await measureCache(),
}) + "\n");

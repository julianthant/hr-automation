import { test } from "vitest";
import assert from "node:assert/strict";
import {
  DEMO_ROWS,
  effectiveStatus,
  isTerminal,
  recordCountsFromStream,
  recordStream,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-data.js";

const READING = DEMO_ROWS["ocr-fall"];
const FINISHED = DEMO_ROWS["ocr-spring"];

test("a run that is still reading shows only the records it has actually reported", () => {
  assert.equal(effectiveStatus(READING), "running");
  const at0 = recordStream(READING, 0);
  assert.ok(at0.total > at0.read.length, "the mid-read fixture has reported everything — it proves nothing");
  assert.ok(at0.read.length > 0, "the mid-read fixture has reported nothing — the list would render empty");
  assert.equal(at0.streaming, true);

  const all = READING.records ?? [];
  assert.deepEqual(
    at0.read.map((r) => r.id),
    all.slice(0, at0.read.length).map((r) => r.id),
  );
});

test("the count fills in as the clock advances — nothing is predicted, nothing is animated", () => {
  const counts = [0, 60, 120, 200].map((tick) => recordStream(READING, tick).read.length);
  for (let i = 1; i < counts.length; i += 1) {
    assert.ok(counts[i] >= counts[i - 1], `the read set shrank between ticks: ${counts.join(" → ")}`);
  }
  assert.ok(counts[counts.length - 1] > counts[0], `nothing arrived over 200s: ${counts.join(" → ")}`);

  const done = recordStream(READING, 10_000);
  assert.equal(done.read.length, done.total);
  assert.equal(done.streaming, false);
});

test("a run that is no longer READING shows every record — terminal or parked at review", () => {
  assert.ok(isTerminal(effectiveStatus(FINISHED)));
  const done = recordStream(FINISHED, 0);
  assert.equal(done.read.length, done.total);
  assert.equal(done.total, (FINISHED.records ?? []).length);
  assert.equal(done.streaming, false);

  const gated = DEMO_ROWS["ocr-summer"];
  assert.equal(effectiveStatus(gated), "waiting");
  const atGate = recordStream(gated, 0);
  assert.equal(atGate.read.length, atGate.total);
  assert.equal(atGate.streaming, false);
});

test("a row with no records has no stream, rather than an empty one", () => {
  const plain = DEMO_ROWS["pl-daniel"];
  assert.equal(plain.records, undefined);
  assert.deepEqual(recordStream(plain, 0), { read: [], total: 0, streaming: false });
});

test("every record on a run that is still READING carries its own instant", () => {
  for (const row of Object.values(DEMO_ROWS)) {
    if (!row.records || row.records.length === 0) continue;
    if (effectiveStatus(row) !== "running") continue;
    for (const rec of row.records) {
      assert.ok(
        rec.readAt !== undefined,
        `${row.id}/${rec.id} is on a ${effectiveStatus(row)} run with no readAt — it would render as already read`,
      );
      assert.doesNotThrow(
        () => {
          const ms = Date.parse(rec.readAt as string);
          assert.ok(Number.isFinite(ms), `${rec.readAt} is not parseable`);
        },
        `${row.id}/${rec.id} stores something that is not a demo instant: ${rec.readAt}`,
      );
    }
  }
});

test("the remainder is a NUMBER — the stream never invents a record", () => {
  const stream = recordStream(READING, 0);
  const authored = new Set((READING.records ?? []).map((r) => r.id));
  for (const rec of stream.read) assert.ok(authored.has(rec.id), `${rec.id} was not on the document`);
  assert.equal(stream.total - stream.read.length, authored.size - stream.read.length);
});

test("record counts map onto the same tally buckets as group members", () => {
  const mid = recordCountsFromStream(recordStream(READING, 0));
  assert.equal(mid.done, 5);
  assert.equal(mid.running, 4);
  assert.equal(mid.rejected, 0);

  const done = recordCountsFromStream(recordStream(FINISHED, 0));
  assert.equal(done.done, 12);
  assert.equal(done.running, 0);
  assert.equal(done.warnings, 0);
});

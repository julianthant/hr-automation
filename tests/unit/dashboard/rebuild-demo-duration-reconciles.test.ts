import { test } from "vitest";
import assert from "node:assert/strict";
import { DEMO_ROWS } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-data.js";

function parseDuration(text: string): number {
  const m = /^(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?$/.exec(text.trim());
  assert.ok(m && text.trim().length > 0, `unparseable duration: ${JSON.stringify(text)}`);
  const [, h, min, s] = m as RegExpExecArray;
  return Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0);
}

test("parseDuration reads every shape the fixtures print", () => {
  assert.equal(parseDuration("31s"), 31);
  assert.equal(parseDuration("6m 59s"), 419);
  assert.equal(parseDuration("2m"), 120);
  assert.equal(parseDuration("1h 4m"), 3840);
  assert.throws(() => parseDuration("about a minute"));
});

test("no run's step durations exceed the run's own total", () => {
  const offenders: string[] = [];

  for (const row of Object.values(DEMO_ROWS)) {
    if (!row.duration) continue;
    const stepSum = row.steps.reduce((a, s) => a + (s.durationSec ?? 0), 0);
    if (stepSum === 0) continue;

    const total = parseDuration(row.duration);
    if (stepSum > total) {
      offenders.push(
        `${row.id}: steps sum to ${stepSum}s but the run reports ${total}s (${row.duration}) — over by ${stepSum - total}s`,
      );
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `a run's parts cannot outrun its whole:\n  ${offenders.join("\n  ")}`,
  );
});

test("every step duration is a non-negative finite number", () => {
  for (const row of Object.values(DEMO_ROWS)) {
    for (const step of row.steps) {
      if (step.durationSec === undefined) continue;
      assert.ok(
        Number.isFinite(step.durationSec) && step.durationSec >= 0,
        `${row.id} / ${step.label}: durationSec is ${step.durationSec}`,
      );
    }
  }
});

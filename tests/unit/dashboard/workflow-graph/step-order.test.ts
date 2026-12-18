import assert from "node:assert/strict";
import { it } from "vitest";
import { moveInOrder } from "../../../../apps/dashboard/src/components/workflow-modifier/blueprint-helpers.js";

it("ignores stale and fractional positions without dirtying the workflow draft", () => {
  const steps = ["read", "review", "write"];
  for (const index of [-1, 3, 0.5, NaN, Infinity]) {
    assert.equal(moveInOrder(steps, index, 1), steps);
    assert.equal(moveInOrder(steps, 1, index), steps);
  }
  assert.equal(moveInOrder(steps, 0, 0), steps);
  assert.deepEqual(steps, ["read", "review", "write"]);
});

it("moves exactly one step in either direction and preserves the original order for undo", () => {
  const steps = ["", "0", "review"];
  assert.deepEqual(moveInOrder(steps, 0, 2), ["0", "review", ""]);
  assert.deepEqual(moveInOrder(steps, 2, 0), ["review", "", "0"]);
  assert.deepEqual(steps, ["", "0", "review"]);
});

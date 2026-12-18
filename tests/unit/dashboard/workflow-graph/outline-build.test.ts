import { test, describe } from "vitest";
import assert from "node:assert/strict";

import { buildOutlineModel } from "../../../../apps/dashboard/src/components/workflow-modifier/graph/outline-build.js";
import type { ActionNodeData } from "../../../../apps/dashboard/src/components/workflow-modifier/graph/graph-types.js";
import type { LaneOpsModel } from "../../../../apps/dashboard/src/components/workflow-modifier/graph/lane-build.js";
import type { WorkflowMetadata } from "../../../../apps/dashboard/src/lib/workflows-context.js";

const STEPS = ["auth:ucpath", "search", "verify", "submit"];

function base(): WorkflowMetadata {
  return { name: "demo", label: "Demo", steps: [...STEPS], systems: [], detailFields: [] };
}

function op(system: string): ActionNodeData {
  return { opId: `${system}.x#click`, kind: "click", system, label: "x" };
}

const laneOps: LaneOpsModel = {
  byStep: {
    search: [op("ucpath"), op("ucpath"), op("ucpath")],
    verify: [op("ucpath")],
  },
  extraLanes: [{ id: "ops-extra", step: "extra", label: "Extra lane", ops: [op("crm"), op("crm")] }],
};

describe("buildOutlineModel", () => {
  test("returns the empty model when there is no base", () => {
    const m = buildOutlineModel(null, {}, "demo", laneOps);
    assert.deepEqual(m, { steps: [], delegation: [], laneIds: [], stepCount: 0, totalOps: 0, systemCount: 0 });
  });

  test("numbers pipeline steps with op counts; appends unnumbered extra lanes", () => {
    const m = buildOutlineModel(base(), {}, "demo", laneOps);
    assert.deepEqual(
      m.steps.map((s) => s.num),
      [1, 2, 3, 4, undefined],
    );
    assert.deepEqual(
      m.steps.map((s) => s.meta),
      ["0", "3", "1", "0", "2"],
    );
    assert.equal(m.steps[4].label, "Extra lane");
  });

  test("lane ids cover steps + extra lanes (the collapse-all set)", () => {
    const m = buildOutlineModel(base(), {}, "demo", laneOps);
    assert.equal(m.laneIds.length, 5);
    assert.ok(m.laneIds.includes("ops-extra"));
    assert.deepEqual(m.laneIds, m.steps.map((s) => s.id));
  });

  test("aggregates totals + distinct systems across every lane", () => {
    const m = buildOutlineModel(base(), {}, "demo", laneOps);
    assert.equal(m.stepCount, 5);
    assert.equal(m.totalOps, 6);
    assert.equal(m.systemCount, 2);
  });

  test("a default non-delegating workflow has no delegation entries", () => {
    const m = buildOutlineModel(base(), {}, "demo", laneOps);
    assert.deepEqual(m.delegation, []);
  });
});

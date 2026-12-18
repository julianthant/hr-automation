import { test, describe } from "vitest";
import assert from "node:assert/strict";

import { buildQueueProjectionRows } from "../../../apps/dashboard/src/components/queue-panel/queue-surface-classifier.js";
import type { TrackerEntry } from "../../../apps/dashboard/src/components/shared/types.js";

const TS = "2026-06-16T10:00:00.000Z";

function entry(
  overrides: Partial<TrackerEntry> & Pick<TrackerEntry, "id" | "workflow" | "status">,
): TrackerEntry {
  return {
    timestamp: TS,
    data: { archetype: "single" },
    ...overrides,
  } as TrackerEntry;
}

function buildOperationProjection(
  workflow: "oath-signature" | "emergency-contact" | "oath-upload",
  coordinatorStatus: TrackerEntry["status"],
  coordinatorStep: string,
  memberStatuses: TrackerEntry["status"][],
) {
  const coordId = `coord-${workflow}`;
  const coordRunId = `coord-run-${workflow}`;

  const coordinator = entry({
    workflow,
    id: coordId,
    runId: coordRunId,
    status: coordinatorStatus,
    step: coordinatorStep,
    data: {
      archetype: "operation",
      queueRowKind: "file",
      pdfOriginalName: "doc.pdf",
      ocrStatus: "approved",
      ocrStep: "approved",
    },
  });

  const childWorkflow =
    workflow === "emergency-contact" ? "emergency-contact" : "oath-signature";
  const members = memberStatuses.map((status, i) =>
    entry({
      workflow: childWorkflow,
      id: `member-${i}`,
      runId: `member-run-${i}`,
      parentRunId: coordRunId,
      status,
      data: { archetype: "operation-member", queueRowKind: "person", name: `Person ${i}` },
    }),
  );

  const allEntries = [coordinator, ...members];
  return buildQueueProjectionRows({
    entries: [coordinator],
    delegationSourceEntries: allEntries,
    workflow,
    workflowLabel: workflow,
  });
}

describe("E2E-106: operation coordinator chip never shows a worst-member 'failed' rollup", () => {
  const COORDINATOR_STATUS: TrackerEntry["status"] = "running";
  const COORDINATOR_STEP = "approved";
  const MIXED_MEMBERS: TrackerEntry["status"][] = ["done", "done", "failed"];

  for (const workflow of [
    "oath-signature",
    "emergency-contact",
    "oath-upload",
  ] as const) {
    test(`${workflow}: all-terminal fan-out with a failed member reads "done", never "failed"`, () => {
      const rows = buildOperationProjection(
        workflow,
        COORDINATOR_STATUS,
        COORDINATOR_STEP,
        MIXED_MEMBERS,
      );

      assert.equal(rows.groupRows.length, 1, "expected one operation group row");
      const proj = rows.groupRows[0]?.projection;
      assert.ok(proj, "projection must exist");
      assert.notEqual(
        proj.status,
        "failed",
        `${workflow} coordinator chip must NOT be "failed" from a worst-member rollup`,
      );
      assert.equal(
        proj.status,
        "done",
        `${workflow} coordinator chip should be "done" once every member is terminal`,
      );
    });
  }

  test("all three workflows yield identical coordinator chip status for the same mixed member set", () => {
    const statuses = (
      [
        "oath-signature",
        "emergency-contact",
        "oath-upload",
      ] as const
    ).map((wf) => {
      const rows = buildOperationProjection(wf, COORDINATOR_STATUS, COORDINATOR_STEP, MIXED_MEMBERS);
      const proj = rows.groupRows[0]?.projection;
      assert.ok(proj, `${wf}: projection must exist`);
      return proj.status;
    });

    assert.equal(statuses[0], statuses[1], "oath-signature and emergency-contact must produce the same coordinator status");
    assert.equal(statuses[1], statuses[2], "emergency-contact and oath-upload must produce the same coordinator status");
  });

  test("coordinator in 'done' state with a failed member stays 'done'", () => {
    for (const workflow of ["oath-signature", "emergency-contact", "oath-upload"] as const) {
      const rows = buildOperationProjection(workflow, "done", "done", ["done", "failed"]);
      const proj = rows.groupRows[0]?.projection;
      assert.ok(proj, `${workflow}: projection must exist`);
      assert.equal(
        proj.status,
        "done",
        `${workflow}: coordinator at "done" step should stay "done", not become "failed"`,
      );
    }
  });

  test("coordinator still shows 'running' while members are in flight (running/queued)", () => {
    for (const workflow of ["oath-signature", "emergency-contact", "oath-upload"] as const) {
      const rows = buildOperationProjection(workflow, "running", "approved", ["running", "pending"]);
      const proj = rows.groupRows[0]?.projection;
      assert.ok(proj, `${workflow}: projection must exist`);
      assert.equal(proj.status, "running");
    }
  });

  test("coordinator flips to 'done' once the whole fan-out is terminal (all members done)", () => {
    for (const workflow of ["oath-signature", "emergency-contact", "oath-upload"] as const) {
      const rows = buildOperationProjection(workflow, "running", "approved", ["done", "done", "done"]);
      const proj = rows.groupRows[0]?.projection;
      assert.ok(proj, `${workflow}: projection must exist`);
      assert.equal(proj.status, "done");
    }
  });

  test("a single completed member flips the coordinator to 'done' (matches the rendered fan-out)", () => {
    for (const workflow of ["oath-signature", "emergency-contact", "oath-upload"] as const) {
      const rows = buildOperationProjection(workflow, "running", "approved", ["done"]);
      const proj = rows.groupRows[0]?.projection;
      assert.ok(proj, `${workflow}: projection must exist`);
      assert.equal(proj.status, "done");
    }
  });
});

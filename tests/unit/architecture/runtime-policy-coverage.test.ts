/**
 * Workflow runtime migration guards (Phase 6).
 *
 * - Every kernel workflow declares runtimePolicy on defineWorkflow.
 * - Every action descriptor in those policies uses valid kind/scope/source.
 * - Batch-view projections cannot target run ids outside opened batch members.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { buildProjectionFromQueueSurface } from "../../../src/domain/workflow-runtime/projection.js";
import {
  operationViewActionsWithinMembers,
  validateWorkflowRuntimePolicy,
} from "../../../src/domain/workflow-runtime/validate.js";
import type { TrackerEntry } from "@hr-automation/tracker/jsonl";
import type { TrackerQueueGroupSurface } from "@hr-automation/domain/queue-surfaces";
import { getAll } from "@hr-automation/runtime/kernel/registry";

// Side-effect imports register every kernel workflow in the metadata registry.
import "@hr-automation/workflows/person-lookup/workflow";
import "@hr-automation/workflows/process-eid/workflow";
import "@hr-automation/workflows/crm-doc-download/workflow";
import "@hr-automation/workflows/emergency-contact/workflow";
import "@hr-automation/workflows/i9-lookup/workflow";
import "@hr-automation/workflows/oath-signature/workflow";
import "@hr-automation/workflows/oath-upload/workflow";
import "@hr-automation/workflows/onbase/workflow";
import "@hr-automation/workflows/ocr/workflow";
import "@hr-automation/workflows/onboarding/workflow";
import "@hr-automation/workflows/old-kronos-reports/workflow";
import "@hr-automation/workflows/separations/workflow";
import "@hr-automation/workflows/sharepoint-download/workflow";
import "@hr-automation/workflows/work-study/workflow";
import "@hr-automation/workflows/salary-cost-transfer/workflow";
import "@hr-automation/workflows/kronos-pay-rule/workflow";

const WORKFLOWS_DIR = join(process.cwd(), "packages/workflows/src/definitions");

function workflowDirs(): string[] {
  return readdirSync(WORKFLOWS_DIR).filter((name) => {
    const full = join(WORKFLOWS_DIR, name);
    return statSync(full).isDirectory();
  });
}

for (const dir of workflowDirs()) {
  const workflowFile = join(WORKFLOWS_DIR, dir, "workflow.ts");
  let src: string;
  try {
    src = readFileSync(workflowFile, "utf8");
  } catch {
    continue;
  }

  if (!src.includes("defineWorkflow(")) continue;

  test(`${dir}/workflow.ts declares runtimePolicy in defineWorkflow`, () => {
    assert.ok(
      src.includes("runtimePolicy:"),
      `packages/workflows/src/definitions/${dir}/workflow.ts calls defineWorkflow but does not declare 'runtimePolicy:'. ` +
        "Spread DEFAULT_WORKFLOW_RUNTIME_POLICY or export a workflow-specific policy constant.",
    );
  });
}

test("registered workflow metadata runtime policies validate action descriptors", () => {
  const errors: string[] = [];
  for (const meta of getAll()) {
    const policy = meta.runtimePolicy;
    assert.ok(
      policy,
      `workflow "${meta.name}" is registered without runtimePolicy metadata`,
    );
    errors.push(...validateWorkflowRuntimePolicy(policy, meta.name));
  }
  assert.deepEqual(errors, [], errors.join("\n"));
});

test("operation-view visible actions stay scoped to opened batch member run ids", () => {
  const members = [
    {
      workflow: "person-lookup",
      id: "member-a",
      runId: "run-a",
      parentRunId: "batch-run",
      status: "failed",
      timestamp: "2026-05-20T12:00:00.000Z",
      data: { archetype: "operation-member" },
    },
    {
      workflow: "person-lookup",
      id: "member-b",
      runId: "run-b",
      parentRunId: "batch-run",
      status: "failed",
      timestamp: "2026-05-20T12:01:00.000Z",
      data: { archetype: "operation-member" },
    },
  ] as TrackerEntry[];

  const surface: TrackerQueueGroupSurface = {
    kind: "operation",
    parentRunId: "batch-run",
    parent: {
      workflow: "person-lookup",
      id: "batch-run",
      runId: "batch-run",
      status: "pending",
      timestamp: "2026-05-20T12:00:00.000Z",
      data: { archetype: "operation" },
    },
    members,
  };

  const projection = buildProjectionFromQueueSurface(surface, {});
  const scoped = {
    ...projection,
    actions: projection.actions.map((action) =>
      action.kind === "retry" || action.kind === "delete"
        ? {
            ...action,
            source: "operation-view" as const,
            scope: "visible-view" as const,
            targets: [{ workflowId: "person-lookup", id: "member-a", runId: "run-a" }],
          }
        : action,
    ),
  };

  assert.deepEqual(operationViewActionsWithinMembers(scoped, ["run-a", "run-b"]), []);

  const leaking = {
    ...scoped,
    actions: scoped.actions.map((action) =>
      action.kind === "retry"
        ? {
            ...action,
            targets: [
              { workflowId: "person-lookup", id: "member-a", runId: "run-a" },
              { workflowId: "person-lookup", id: "outside", runId: "outside-run" },
            ],
          }
        : action,
    ),
  };
  const errors = operationViewActionsWithinMembers(leaking, ["run-a", "run-b"]);
  assert.ok(errors.length > 0);
  assert.match(errors[0] ?? "", /outside-run/);
});

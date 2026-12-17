/**
 * Every registered workflow must have an `INSTANCE_LABELS` entry so its
 * session-drawer instance is recognized (resolves to a workflow, not
 * `null`) and round-trips through `workflowNameFromInstance`. Without an
 * entry a workflow still launches a session row, but it shows up unlabeled
 * (`workflow: null`) — the "shows up but isn't hooked in" failure mode.
 *
 * Importing the workflow barrels below registers each `defineWorkflow` into
 * the kernel registry (side effect), so `getAll()` is the authoritative,
 * exact set — no fragile source parsing of `name:`.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

// Side-effect registration of every workflow. Keep in sync with new workflows;
// the guard below fails loudly if a registered workflow lacks a label, but a
// missing import here would silently shrink the checked set — so this list
// mirrors src/tracker/dashboard/workflows.ts plus old-kronos-reports.
import "@hr-automation/workflows/crm-doc-download";
import "@hr-automation/workflows/emergency-contact";
import "@hr-automation/workflows/oath-signature";
import "@hr-automation/workflows/oath-upload";
import "@hr-automation/workflows/onboarding";
import "@hr-automation/workflows/ocr";
import "@hr-automation/workflows/person-lookup";
import "@hr-automation/workflows/process-eid";
import "@hr-automation/workflows/separations";
import "@hr-automation/workflows/sharepoint-download";
import "@hr-automation/workflows/work-study";
import "@hr-automation/workflows/salary-cost-transfer";
import "@hr-automation/workflows/kronos-pay-rule";
import "@hr-automation/workflows/old-kronos-reports";
import "@hr-automation/workflows/i9-lookup";

import { getAll } from "@hr-automation/runtime/kernel/registry";
import { INSTANCE_LABELS, workflowNameFromInstance } from "@hr-automation/tracker/session-events";

test("every registered workflow has an INSTANCE_LABELS entry", () => {
  const missing = getAll()
    .map((wf) => wf.name)
    .filter((name) => !Object.prototype.hasOwnProperty.call(INSTANCE_LABELS, name));
  assert.deepEqual(
    missing,
    [],
    `These registered workflows have no INSTANCE_LABELS entry, so their session ` +
      `rows resolve to workflow:null (unlabeled in the terminal drawer). Add an ` +
      `entry in packages/tracker/src/session-events.ts: ${missing.join(", ")}`,
  );
});

test("INSTANCE_LABELS round-trips name ↔ label via workflowNameFromInstance", () => {
  for (const [name, label] of Object.entries(INSTANCE_LABELS)) {
    assert.equal(
      workflowNameFromInstance(`${label} 1`),
      name,
      `"${label} 1" must resolve back to "${name}"`,
    );
  }
});

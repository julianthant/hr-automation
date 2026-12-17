import { getAll } from "@hr-automation/runtime/kernel/registry";
import { test } from "vitest";
import assert from "node:assert/strict";
import { WORKFLOW_LOADERS, listWorkflowNames, loadWorkflow } from "@hr-automation/workflows/catalog";

test("listing the daemon catalog and rejecting unknown workflows leaves definitions unloaded", async () => {
  assert.equal(listWorkflowNames().length, 15);
  assert.equal(await loadWorkflow("unknown"), null);
  assert.deepEqual(getAll(), []);
});

test("ocr is NOT in the daemon registry — HTTP-only workflow", () => {
  assert.ok(!("ocr" in WORKFLOW_LOADERS), "OCR should not be daemon-spawnable");
  assert.ok(!listWorkflowNames().includes("ocr"));
});

test("person-lookup is daemon-spawnable", async () => {
  assert.ok("person-lookup" in WORKFLOW_LOADERS);
  assert.ok(listWorkflowNames().includes("person-lookup"));

  const workflow = await WORKFLOW_LOADERS["person-lookup"]();
  assert.equal(workflow.config.name, "person-lookup");
});

test("process-eid is daemon-spawnable and operator-startable", async () => {
  assert.ok("process-eid" in WORKFLOW_LOADERS);
  assert.ok(listWorkflowNames().includes("process-eid"));

  const workflow = await WORKFLOW_LOADERS["process-eid"]();
  assert.equal(workflow.config.name, "process-eid");
  assert.equal(workflow.config.label, "Process EID");
});

test("retired person-match workflow has no daemon-loader alias", () => {
  assert.ok(!("person-match" in WORKFLOW_LOADERS));
  assert.ok(!listWorkflowNames().includes("person-match"));
});

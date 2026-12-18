import assert from "node:assert/strict";
import { test } from "vitest";
import {
  DEMO_ROWS, effectiveStatus, linkedGroupSummary, memberNavigation, sharedMemberPipeline,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-data.js";
import { receiptFor } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-evidence-wire.js";
import { deriveBumpPlan, submitVersionBump } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-archive-wire.js";
import { initNavHistory, selectTab } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-nav-history.js";
import { deriveStartPlan, type UploadFileFixture } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-runstart-wire.js";
import { DEMO_WORKFLOWS, requireStartCapability } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-wire.js";

test("a missing signer stays unverified without losing the neighboring confirmations", () => {
  const group = DEMO_ROWS["oath-batch"];
  assert.ok(group);
  const row = { ...group, memberIds: ["oath-m-0", "missing", "oath-m-1"] };
  assert.equal(effectiveStatus(row), "doneWarnings");
  assert.equal(sharedMemberPipeline(row), null);
  const receipt = receiptFor(row);
  assert.deepEqual(receipt?.members?.map(member => [member.rowId, member.readBack, member.confirmation]), [
    ["oath-m-0", "verified", "OATH-2026-4400"],
    ["missing", "unverified", undefined],
    ["oath-m-1", "verified", "OATH-2026-4407"],
  ]);
});

test("a broken link cannot navigate to a different signer", () => {
  const row = DEMO_ROWS["ou-packet"];
  assert.ok(row?.linkedGroup);
  const linkedGroup = { ...row.linkedGroup, ids: ["missing", "ou-s-1"] };
  assert.equal(linkedGroupSummary({ ...row, linkedGroup }), null);
});

test("member navigation wraps in attention order only for a row in its own group", () => {
  const member = DEMO_ROWS["oath-m-2"];
  assert.ok(member);
  const nav = memberNavigation(member);
  assert.ok(nav);
  assert.equal(nav.idx, 0);
  assert.equal(nav.previous, "oath-m-9");
  assert.equal(nav.next, "oath-m-0");
  assert.equal(memberNavigation({ ...member, parentId: "ec-packet" }), null);
  assert.equal(memberNavigation({ ...member, parentId: "absent" }), null);
});

test("tab navigation keeps the empty selection and ignores an invalid history cursor", () => {
  const history = initNavHistory({ workflow: "Example", rowId: "", tab: null });
  assert.deepEqual(selectTab(history, "people").places.at(-1), { workflow: "Example", rowId: "", tab: "people" });
  const stale = { ...history, index: 1 };
  assert.equal(selectTab(stale, "people"), stale);
});

test("one invalid page count blocks the entire merged upload", () => {
  const workflow = DEMO_WORKFLOWS.onbase;
  const method = requireStartCapability(workflow).methods.find(item => item.kind === "upload");
  assert.ok(method?.merge);
  const file: UploadFileFixture = { id: "first", fileName: "first.pdf", kind: "pdf", sizeLabel: "1 KB", pageCount: 1 };
  for (const pageCount of [0, -1, 1.5, NaN]) {
    const files: UploadFileFixture[] = [file, { ...file, id: "second", fileName: "second.pdf", pageCount }];
    assert.deepEqual(deriveStartPlan({ workflow, method, files }).rows, []);
  }
});

test("a complete change record cannot apply a version bump without a workflow", () => {
  const plan = deriveBumpPlan("workflow", [], []);
  const result = submitVersionBump(plan, { what: "New label", why: "Clarify the step" });
  assert.equal(result.state, "rejected");
  assert.equal(result.code, "missing-workflow");
});

import { privateValue } from "@hr-automation/platform/private-data";
import { test } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";

import {
  createDelegationRuntime,
  readQueueStateIncludingTerminals,
  rawOathRecordFromStub,
  approvedOathRecordsFromStub,
  type GatedWorkflowSpec,
  type StubOcrRecord,
} from "./_runtime/index.js";
import { OATH_SIGNATURE_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/workflows/oath-signature/workflow";

const REAL_TRACKER_DIR = ".tracker";
const FIXTURE_PDF = "data/documents/multiple-oath.pdf";

function snapshotRealTracker(): string[] | null {
  if (!existsSync(REAL_TRACKER_DIR)) return null;
  return readdirSync(REAL_TRACKER_DIR).sort();
}

async function waitForQueue(
  workflow: string,
  dir: string,
  pred: (st: Awaited<ReturnType<typeof readQueueStateIncludingTerminals>>) => boolean,
  timeoutMs = 12_000,
): Promise<void> {
  const start = Date.now();
  for (;;) {
    const st = await readQueueStateIncludingTerminals(workflow, dir);
    if (pred(st)) return;
    if (Date.now() - start > timeoutMs) {
      throw new Error(`waitForQueue(${workflow}) timed out: ${JSON.stringify(st)}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

const oathSignatureStub: GatedWorkflowSpec = {
  name: "oath-signature",
  label: "Oath Signature",
  code: "os",
  stages: ["ucpath-auth", "transaction"],
  gatedStages: ["transaction"],
  archetype: "single",
  inputSubject: "eid",
  runtimePolicy: OATH_SIGNATURE_WORKFLOW_RUNTIME_POLICY,
  initialData: (input) => {
    const r = input as Record<string, unknown>;
    return {
      emplId: typeof r.emplId === "string" ? r.emplId : "",
      ...(typeof r.name === "string" ? { name: r.name } : {}),
    };
  },
  getId: (d) => d.emplId ?? "",
  getName: (d) => d.name ?? "",
  deriveItemId: (input) => input.id,
  operatorSubject: (input) => {
    const r = input as Record<string, unknown>;
    return { kind: "eid", label: typeof r.emplId === "string" ? r.emplId : input.id };
  },
};

const STUB_RECORDS: StubOcrRecord[] = [
  { sourcePage: 1, rowIndex: 0, printedName: privateValue("name:01332c876518a793"), employeeId: privateValue("id:dfa73f9264a72c07"), employeeSigned: true, dateSigned: "05/01/2026" },
  { sourcePage: 2, rowIndex: 0, printedName: "Richard Roe", employeeId: "10000002", employeeSigned: true, dateSigned: "05/01/2026" },
  { sourcePage: 3, rowIndex: 0, printedName: "Sam Stone", employeeId: "10000003", employeeSigned: true, dateSigned: "05/02/2026" },
];

test("OCR → oath-signature approveTo fan-out: projection correct under hold/cancel/release", async (t) => {
  const before = snapshotRealTracker();

  const rt = await createDelegationRuntime({
    workflows: [{ workflow: oathSignatureStub, instances: 3 }],
    ocr: { formType: "oath" },
    idleTimeoutMs: 30_000,
  });
  t.onTestFinished(() => rt.cleanup());

  rt.stubOcr(STUB_RECORDS.map(rawOathRecordFromStub));
  rt.holdAll("oath-signature", "transaction");

  const PARENT_RUN = "op-parent-star-oathsig";
  const ocr = await rt.enqueueOcr({
    fixturePath: FIXTURE_PDF,
    originalName: "multiple-oath.pdf",
    parentRunId: PARENT_RUN,
  });
  await rt.waitForEvent("ocr:awaiting-approval", { runId: ocr.runId });

  const children = await rt.approveOcr({
    sessionId: ocr.sessionId,
    runId: ocr.runId,
    records: approvedOathRecordsFromStub(STUB_RECORDS),
    childWorkflow: "oath-signature",
  });
  assert.equal(children.length, 3, "approve fan-out enqueues exactly 3 signer children");
  const [c1, c2, c3] = children;

  await rt.waitForEvent("step:start", { step: "transaction", count: 3 });

  await rt.waitForEvent("run:terminal", { runId: ocr.runId, occasion: "completed" });

  await rt.cancel(c2!.runId);
  await waitForQueue("oath-signature", rt.trackerDir, (st) =>
    st.failed.some((i) => i.runId === c2!.runId),
  );
  await rt.waitForEvent("run:terminal", { runId: c2!.runId, occasion: "cancelled" });

  const midState = await readQueueStateIncludingTerminals("oath-signature", rt.trackerDir);
  assert.equal(
    midState.done.some((i) => i.runId === c1!.runId || i.runId === c3!.runId),
    false,
    "siblings must NOT be done while still held",
  );
  assert.equal(
    midState.failed.some((i) => i.runId === c1!.runId || i.runId === c3!.runId),
    false,
    "siblings must NOT be failed by the cancel of child2",
  );

  rt.release(c1!.runId, "transaction");
  rt.release(c3!.runId, "transaction");
  await rt.waitForEvent("run:terminal", { runId: c1!.runId, occasion: "completed" });
  await rt.waitForEvent("run:terminal", { runId: c3!.runId, occasion: "completed" });
  await waitForQueue("oath-signature", rt.trackerDir, (st) =>
    [c1!.runId, c3!.runId].every((id) => st.done.some((i) => i.runId === id)),
  );

  const dash = rt.dashboard();

  const kids = await rt.children(PARENT_RUN);
  const sigKids = kids.filter((k) => k.workflow === "oath-signature");
  assert.equal(sigKids.length, 3, "exactly 3 oath-signature children under the OCR run");
  assert.deepEqual(
    new Set(sigKids.map((k) => k.runId)),
    new Set([c1!.runId, c2!.runId, c3!.runId]),
    "children() returns the 3 enqueued signer runs",
  );

  const ocrRow = dash.row("ocr", ocr.runId);
  assert.equal(ocrRow.archetype, "preview", "OCR parent row archetype is preview");
  assert.equal(ocrRow.title, "multiple-oath.pdf", "OCR (file kind) title is the PDF filename");
  assert.equal(ocrRow.subtitle, "<traceId>", "OCR (file kind) subtitle is the trace id");
  assert.equal(ocrRow.data.queueRowKind, "file", "OCR row is file-kind (pdf input)");
  assert.equal(ocrRow.data.__traceId, "<traceId>", "OCR row carries a (scrubbed) trace id");
  assert.equal(ocrRow.status, "done", "OCR row is terminal done after approval");

  const byEid: Record<string, { name: string }> = {
    [privateValue("id:dfa73f9264a72c07")]: { name: privateValue("name:01332c876518a793") },
    "10000002": { name: "Richard Roe" },
    "10000003": { name: "Sam Stone" },
  };
  for (const c of [c1!, c2!, c3!]) {
    const row = dash.row("oath-signature", c.runId);
    assert.equal(row.parentRunId, PARENT_RUN, `signer ${c.itemId} parentRunId === the delegating run`);
    assert.equal(row.archetype, "operation-member", `signer ${c.itemId} is a batch-member`);
    const emplId = row.data.emplId;
    assert.ok(emplId && byEid[emplId], `signer ${c.itemId} carries a known EID (got ${emplId})`);
    assert.equal(row.title, byEid[emplId!]!.name, `signer ${c.itemId} title is the resolved name`);
    assert.equal(row.subtitle, emplId, `signer ${c.itemId} subtitle is the EID`);
    assert.equal(row.data.__traceId, "<traceId>", `signer ${c.itemId} carries a (scrubbed) trace id`);
  }

  assert.equal(dash.row("oath-signature", c2!.runId).statusLabel, "Cancelled");
  assert.equal(dash.row("oath-signature", c2!.runId).status, "failed");
  assert.equal(dash.row("oath-signature", c2!.runId).step, "cancelled");
  assert.equal(dash.row("oath-signature", c1!.runId).statusLabel, "Done");
  assert.equal(dash.row("oath-signature", c3!.runId).statusLabel, "Done");

  const anchor = dash.groupAnchor("oath-signature", PARENT_RUN);
  assert.equal(anchor.memberCount, 3, "oath-signature group anchor has 3 members");
  assert.equal(anchor.kind, "operation", "delegated signer members render as an operation surface");
  assert.equal(anchor.subtitle, "<traceId>", "group anchor subtitle is the trace id");

  assert.equal(new Set(sigKids.map((k) => k.runId)).size, 3, "no duplicate signer runs in projection");

  await rt.cleanup();

  assert.deepEqual(snapshotRealTracker(), before, "real .tracker/ unchanged by the harness");
  assert.equal(existsSync(rt.trackerDir), false, "temp tracker dir removed by cleanup");
});

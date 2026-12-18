import { privateValue } from "@hr-automation/platform/private-data";
import { test } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";

import {
  createDelegationRuntime,
  readQueueStateIncludingTerminals,
  rawEcRecordFromStub,
  approvedEcRecordsFromStub,
  type GatedWorkflowSpec,
  type StubEcOcrRecord,
} from "./_runtime/index.js";
import { EMERGENCY_CONTACT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/workflows/emergency-contact/workflow";

const REAL_TRACKER_DIR = ".tracker";
const FIXTURE_PDF = "data/documents/emergency-contacts.pdf";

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

const emergencyContactStub: GatedWorkflowSpec = {
  name: "emergency-contact",
  label: "Emergency Contact",
  code: "ec",
  stages: ["ucpath-auth", "transaction"],
  gatedStages: ["transaction"],
  archetype: "operation",
  inputSubject: "name",
  runtimePolicy: EMERGENCY_CONTACT_WORKFLOW_RUNTIME_POLICY,
  initialData: (input) => {
    const r = input as Record<string, unknown>;
    const employee = (r.employee as Record<string, unknown> | undefined) ?? {};
    const emplId = typeof employee.employeeId === "string" ? employee.employeeId : "";
    const name = typeof employee.name === "string" ? employee.name : "";
    return {
      emplId,
      ...(name ? { employeeName: name, name } : {}),
    };
  },
  getId: (d) => d.emplId ?? "",
  getName: (d) => d.employeeName ?? d.name ?? "",
  deriveItemId: (input) => input.id,
  operatorSubject: (input) => {
    const r = input as Record<string, unknown>;
    const employee = (r.employee as Record<string, unknown> | undefined) ?? {};
    const name = typeof employee.name === "string" ? employee.name : "";
    const emplId = typeof employee.employeeId === "string" ? employee.employeeId : "";
    return { kind: "person", label: name || emplId || input.id };
  },
};

const STUB_RECORDS: StubEcOcrRecord[] = [
  {
    sourcePage: 1,
    employee: { name: privateValue("name:01332c876518a793"), employeeId: privateValue("id:dfa73f9264a72c07") },
    emergencyContact: {
      name: "John Doe",
      relationship: "Spouse",
      sameAddressAsEmployee: true,
      cellPhone: "(555) 010-0001",
    },
  },
  {
    sourcePage: 2,
    employee: { name: "Richard Roe", employeeId: "10000002" },
    emergencyContact: {
      name: "Mary Roe",
      relationship: "Mother",
      sameAddressAsEmployee: false,
      address: { street: "100 Fake St", city: "San Diego", state: "CA", zip: "92093" },
      cellPhone: "(555) 010-0002",
    },
  },
  {
    sourcePage: 3,
    employee: { name: "Sam Stone", employeeId: "10000003" },
    emergencyContact: {
      name: "Pat Stone",
      relationship: "Sibling",
      sameAddressAsEmployee: true,
      homePhone: "(555) 010-0003",
    },
  },
];

test("OCR → emergency-contact approveTo fan-out: projection correct under hold/cancel/release", async (t) => {
  const before = snapshotRealTracker();

  const rt = await createDelegationRuntime({
    workflows: [{ workflow: emergencyContactStub, instances: 3 }],
    ocr: { formType: "emergency-contact" },
    idleTimeoutMs: 30_000,
  });
  t.onTestFinished(() => rt.cleanup());

  rt.stubOcr(STUB_RECORDS.map(rawEcRecordFromStub));
  rt.holdAll("emergency-contact", "transaction");

  const PARENT_RUN = "op-parent-star-ec";
  const ocr = await rt.enqueueOcr({
    fixturePath: FIXTURE_PDF,
    originalName: "emergency-contacts.pdf",
    parentRunId: PARENT_RUN,
  });
  await rt.waitForEvent("ocr:awaiting-approval", { runId: ocr.runId });

  const children = await rt.approveOcr({
    sessionId: ocr.sessionId,
    runId: ocr.runId,
    records: approvedEcRecordsFromStub(STUB_RECORDS),
    childWorkflow: "emergency-contact",
  });
  assert.equal(children.length, 3, "approve fan-out enqueues exactly 3 emergency-contact children");
  const [c1, c2, c3] = children;

  for (let i = 0; i < children.length; i++) {
    assert.equal(
      children[i]!.itemId,
      `ocr-ec-${ocr.runId}-r${i}`,
      `child ${i} itemId follows the EC approveTo.deriveItemId shape`,
    );
  }

  await rt.waitForEvent("step:start", { step: "transaction", count: 3 });

  await rt.waitForEvent("run:terminal", { runId: ocr.runId, occasion: "completed" });

  await rt.cancel(c2!.runId);
  await waitForQueue("emergency-contact", rt.trackerDir, (st) =>
    st.failed.some((i) => i.runId === c2!.runId),
  );
  await rt.waitForEvent("run:terminal", { runId: c2!.runId, occasion: "cancelled" });

  const midState = await readQueueStateIncludingTerminals("emergency-contact", rt.trackerDir);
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
  await waitForQueue("emergency-contact", rt.trackerDir, (st) =>
    [c1!.runId, c3!.runId].every((id) => st.done.some((i) => i.runId === id)),
  );

  const dash = rt.dashboard();

  const kids = await rt.children(PARENT_RUN);
  const ecKids = kids.filter((k) => k.workflow === "emergency-contact");
  assert.equal(ecKids.length, 3, "exactly 3 emergency-contact children under the OCR run");
  assert.deepEqual(
    new Set(ecKids.map((k) => k.runId)),
    new Set([c1!.runId, c2!.runId, c3!.runId]),
    "children() returns the 3 enqueued EC runs",
  );

  const ocrRow = dash.row("ocr", ocr.runId);
  assert.equal(ocrRow.archetype, "preview", "OCR parent row archetype is preview");
  assert.equal(ocrRow.title, "emergency-contacts.pdf", "OCR (file kind) title is the PDF filename");
  assert.equal(ocrRow.subtitle, "<traceId>", "OCR (file kind) subtitle is the trace id");
  assert.equal(ocrRow.data.queueRowKind, "file", "OCR row is file-kind (pdf input)");
  assert.equal(ocrRow.data.__traceId, "<traceId>", "OCR row carries a (scrubbed) trace id");
  assert.equal(ocrRow.status, "done", "OCR row is terminal done after approval");
  const rawOcrTraceId = dash.timeline("ocr", ocr.runId).at(-1)?.data?.__traceId;
  assert.match(
    String(rawOcrTraceId),
    /^oc-\d{6}-[a-z0-9]{4}$/,
    "OCR root (no operation intent) brands the default `oc-` code",
  );

  const byEid: Record<string, { name: string }> = {
    [privateValue("id:dfa73f9264a72c07")]: { name: privateValue("name:01332c876518a793") },
    "10000002": { name: "Richard Roe" },
    "10000003": { name: "Sam Stone" },
  };
  for (const c of [c1!, c2!, c3!]) {
    const row = dash.row("emergency-contact", c.runId);
    assert.equal(row.parentRunId, PARENT_RUN, `EC child ${c.itemId} parentRunId === the delegating run`);
    assert.equal(row.archetype, "operation-member", `EC child ${c.itemId} is a batch-member`);
    const emplId = row.data.emplId;
    assert.ok(emplId && byEid[emplId], `EC child ${c.itemId} carries a known EID (got ${emplId})`);
    assert.equal(row.title, byEid[emplId!]!.name, `EC child ${c.itemId} title is the resolved name`);
    assert.equal(row.subtitle, emplId, `EC child ${c.itemId} subtitle is the EID`);
    assert.equal(row.data.__traceId, "<traceId>", `EC child ${c.itemId} carries a (scrubbed) trace id`);
    const childTraceId = dash.timeline("emergency-contact", c.runId).at(-1)?.data?.__traceId;
    assert.match(
      String(childTraceId),
      /^oc-\d{6}-[a-z0-9]{4}$/,
      `EC child ${c.itemId} trace id shares the OCR root's oc- prefix`,
    );
  }

  assert.equal(dash.row("emergency-contact", c2!.runId).statusLabel, "Cancelled");
  assert.equal(dash.row("emergency-contact", c2!.runId).status, "failed");
  assert.equal(dash.row("emergency-contact", c2!.runId).step, "cancelled");
  assert.equal(dash.row("emergency-contact", c1!.runId).statusLabel, "Done");
  assert.equal(dash.row("emergency-contact", c3!.runId).statusLabel, "Done");

  const anchor = dash.groupAnchor("emergency-contact", PARENT_RUN);
  assert.equal(anchor.memberCount, 3, "emergency-contact group anchor has 3 members");
  assert.equal(anchor.kind, "operation", "delegated EC members render as an operation surface");
  assert.equal(anchor.subtitle, "<traceId>", "group anchor subtitle is the trace id");

  assert.equal(new Set(ecKids.map((k) => k.runId)).size, 3, "no duplicate EC child runs in projection");

  await rt.cleanup();

  assert.deepEqual(snapshotRealTracker(), before, "real .tracker/ unchanged by the harness");
  assert.equal(existsSync(rt.trackerDir), false, "temp tracker dir removed by cleanup");
});

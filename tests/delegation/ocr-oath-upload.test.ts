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
import { OATH_UPLOAD_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/workflows/oath-upload/workflow";

const REAL_TRACKER_DIR = ".tracker";
const FIXTURE_PDF = "data/documents/single-oath.pdf";
const PDF_NAME = "single-oath.pdf";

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

const oathUploadStub: GatedWorkflowSpec = {
  name: "oath-upload",
  label: "Oath Upload",
  code: "ou",
  stages: ["wait-signatures", "submit"],
  gatedStages: ["wait-signatures"],
  archetype: "single",
  inputSubject: "pdf",
  runtimePolicy: OATH_UPLOAD_WORKFLOW_RUNTIME_POLICY,
  initialData: (input) => {
    const r = input as Record<string, unknown>;
    return {
      pdfOriginalName: typeof r.pdfOriginalName === "string" ? r.pdfOriginalName : "",
      ...(typeof r.sessionId === "string" ? { sessionId: r.sessionId } : {}),
      ...(Array.isArray(r.signerItemIds)
        ? { signerItemIds: JSON.stringify(r.signerItemIds) }
        : {}),
    };
  },
  getId: (d) => d.sessionId ?? "",
  getName: (d) => d.pdfOriginalName ?? "",
  deriveItemId: (input) => input.id,
  operatorSubject: (input) => {
    const r = input as Record<string, unknown>;
    return {
      kind: "pdf",
      label: typeof r.pdfOriginalName === "string" ? r.pdfOriginalName : input.id,
    };
  },
};

const STUB_RECORDS: StubOcrRecord[] = [
  {
    sourcePage: 1,
    rowIndex: 0,
    printedName: privateValue("name:01332c876518a793"),
    employeeId: privateValue("id:dfa73f9264a72c07"),
    employeeSigned: true,
    dateSigned: "05/01/2026",
  },
];

test(
  "OCR → oath-upload approveDocumentTo once-per-document fan-out: projection correct",
  async (t) => {
    const before = snapshotRealTracker();

    const rt = await createDelegationRuntime({
      workflows: [oathSignatureStub, oathUploadStub],
      ocr: { formType: "oath" },
      idleTimeoutMs: 1_000,
    });
    t.onTestFinished(() => rt.cleanup());

    rt.stubOcr(STUB_RECORDS.map(rawOathRecordFromStub));
    rt.holdAll("oath-signature", "transaction");
    rt.holdAll("oath-upload", "wait-signatures");

    const PARENT_RUN = "op-parent-star-oathup";
    const ocr = await rt.enqueueOcr({
      fixturePath: FIXTURE_PDF,
      originalName: PDF_NAME,
      parentRunId: PARENT_RUN,
    });
    await rt.waitForEvent("ocr:awaiting-approval", { runId: ocr.runId });

    const children = await rt.approveOcr({
      sessionId: ocr.sessionId,
      runId: ocr.runId,
      records: approvedOathRecordsFromStub(STUB_RECORDS),
      childWorkflows: ["oath-signature", "oath-upload"],
    });
    const signerChildren = children.filter((c) => c.workflow === "oath-signature");
    const ticketChildren = children.filter((c) => c.workflow === "oath-upload");
    assert.equal(signerChildren.length, 1, "approve fan-out enqueues exactly 1 signer child");
    assert.equal(ticketChildren.length, 1, "approve fan-out enqueues exactly 1 ticket child");
    const signer = signerChildren[0]!;
    const ticket = ticketChildren[0]!;

    assert.equal(
      signer.itemId,
      `ocr-oath-${ocr.runId}-r0`,
      "signer itemId follows oath approveTo.deriveItemId",
    );
    assert.equal(
      ticket.itemId,
      `ocr-oath-upload-${ocr.runId}`,
      "ticket itemId follows oath approveDocumentTo.deriveItemId",
    );

    await rt.waitForEvent("step:start", { step: "transaction", count: 1 });
    await rt.waitForEvent("step:start", { step: "wait-signatures", count: 1 });

    await rt.waitForEvent("run:terminal", { runId: ocr.runId, occasion: "completed" });

    const dash = rt.dashboard();

    const kids = await rt.children(PARENT_RUN);
    const signerKids = kids.filter((k) => k.workflow === "oath-signature");
    const ticketKids = kids.filter((k) => k.workflow === "oath-upload");
    assert.equal(signerKids.length, 1, "exactly 1 oath-signature signer child under the OCR run");
    assert.equal(ticketKids.length, 1, "exactly 1 oath-upload ticket child under the OCR run");
    assert.equal(
      new Set([...signerKids, ...ticketKids].map((k) => k.runId)).size,
      2,
      "signer + ticket are 2 distinct runs (no orphan/double-count)",
    );
    assert.equal(signerKids[0]!.runId, signer.runId, "children() returns the enqueued signer run");
    assert.equal(ticketKids[0]!.runId, ticket.runId, "children() returns the enqueued ticket run");

    const ocrRow = dash.row("ocr", ocr.runId);
    assert.equal(ocrRow.archetype, "preview", "OCR parent row archetype is preview");
    assert.equal(ocrRow.title, PDF_NAME, "OCR (file kind) title is the PDF filename");
    assert.equal(ocrRow.subtitle, "<traceId>", "OCR (file kind) subtitle is the trace id");
    assert.equal(ocrRow.data.queueRowKind, "file", "OCR row is file-kind (pdf input)");
    assert.equal(ocrRow.data.__traceId, "<traceId>", "OCR row carries a (scrubbed) trace id");
    assert.equal(ocrRow.status, "done", "OCR row is terminal done after approval");

    const signerRow = dash.row("oath-signature", signer.runId);
    assert.equal(signerRow.parentRunId, PARENT_RUN, "signer parentRunId === the delegating run");
    assert.equal(signerRow.archetype, "operation-member", "signer row is a batch-member");
    assert.equal(signerRow.data.emplId, privateValue("id:dfa73f9264a72c07"), "signer carries the synthetic EID");
    assert.equal(signerRow.title, privateValue("name:01332c876518a793"), "signer title is the resolved name");
    assert.equal(signerRow.subtitle, privateValue("id:dfa73f9264a72c07"), "signer subtitle is the EID");
    assert.equal(signerRow.data.__traceId, "<traceId>", "signer carries a (scrubbed) trace id");

    const ticketRow = dash.row("oath-upload", ticket.runId);
    assert.equal(ticketRow.parentRunId, PARENT_RUN, "ticket parentRunId === the delegating run");
    assert.equal(ticketRow.data.queueRowKind, "file", "ticket row is file-kind (pdf input)");
    assert.equal(ticketRow.title, PDF_NAME, "ticket (file kind) title is the PDF filename");
    assert.equal(ticketRow.subtitle, "<traceId>", "ticket (file kind) subtitle is the trace id");
    assert.equal(ticketRow.data.__traceId, "<traceId>", "ticket carries a (scrubbed) trace id");
    assert.deepEqual(
      JSON.parse(ticketRow.data.signerItemIds ?? "[]"),
      [signer.itemId],
      "ticket input carries signerItemIds = [the signer itemId]",
    );

    const ocrTraceId = String(dash.timeline("ocr", ocr.runId).at(-1)?.data?.__traceId ?? "");
    const signerTraceId = String(
      dash.timeline("oath-signature", signer.runId).at(-1)?.data?.__traceId ?? "",
    );
    const ticketTraceId = String(
      dash.timeline("oath-upload", ticket.runId).at(-1)?.data?.__traceId ?? "",
    );
    const ocPrefix = /^oc-\d{6}-[a-z0-9]{4}$/;
    assert.match(ocrTraceId, ocPrefix, "OCR root (no operation intent) brands the default `oc-` code");
    assert.match(signerTraceId, ocPrefix, "signer trace id shares the root's `oc-` prefix");
    assert.match(ticketTraceId, ocPrefix, "ticket trace id shares the root's `oc-` prefix");
    const sharedPrefix = ocrTraceId.slice(0, "oc-HHMMSS".length);
    assert.ok(
      signerTraceId.startsWith(sharedPrefix) && ticketTraceId.startsWith(sharedPrefix),
      `signer + ticket share the OCR root's oc-<HHMMSS> prefix (${sharedPrefix})`,
    );

    const signerAnchor = dash.groupAnchor("oath-signature", PARENT_RUN);
    assert.equal(signerAnchor.memberCount, 1, "oath-signature anchor has 1 signer member");
    assert.equal(
      signerAnchor.kind,
      "operation",
      "a lone delegated signer renders as an operation surface (alwaysOperationDelegatedMembers)",
    );
    assert.equal(signerAnchor.subtitle, "<traceId>", "signer anchor subtitle is the trace id");

    await rt.cancel(ticket.runId);
    await waitForQueue("oath-upload", rt.trackerDir, (st) =>
      st.failed.some((i) => i.runId === ticket.runId),
    );
    await rt.waitForEvent("run:terminal", { runId: ticket.runId, occasion: "cancelled" });

    const cancelledTicket = rt.dashboard().row("oath-upload", ticket.runId);
    assert.equal(cancelledTicket.status, "failed", "cancelled ticket is status failed");
    assert.equal(cancelledTicket.statusLabel, "Cancelled", "cancelled ticket shows the Cancelled label");
    assert.equal(cancelledTicket.step, "cancelled", "cancelled ticket step is cancelled");

    const signerMid = await readQueueStateIncludingTerminals("oath-signature", rt.trackerDir);
    assert.equal(
      signerMid.done.some((i) => i.runId === signer.runId),
      false,
      "signer must NOT be done while still held",
    );
    assert.equal(
      signerMid.failed.some((i) => i.runId === signer.runId),
      false,
      "signer must NOT be failed by the cancel of the ticket",
    );

    rt.release(signer.runId, "transaction");
    await rt.waitForEvent("run:terminal", { runId: signer.runId, occasion: "completed" });
    await waitForQueue("oath-signature", rt.trackerDir, (st) =>
      st.done.some((i) => i.runId === signer.runId),
    );
    assert.equal(
      rt.dashboard().row("oath-signature", signer.runId).statusLabel,
      "Done",
      "released signer reaches Done after the ticket cancel",
    );

    await rt.cleanup();

    assert.deepEqual(snapshotRealTracker(), before, "real .tracker/ unchanged by the harness");
    assert.equal(existsSync(rt.trackerDir), false, "temp tracker dir removed by cleanup");
  },
);

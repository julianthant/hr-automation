import { privateValue } from "@hr-automation/platform/private-data";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { buildTraceId } from "@hr-automation/domain/queue-trace-id";
import { emitTrackerRow, type StampedData } from "@hr-automation/tracker/jsonl-io";
import { rowsDir } from "@hr-automation/tracker/paths";

const dir = process.argv[2] ?? "generated/.dashboard-preview/tracker";
mkdirSync(rowsDir(dir), { recursive: true });

const baseAt = new Date();

const fakeParentRunId = randomUUID();

function oathRow(): void {
  const runId = randomUUID();
  const id = "oath-warn-fixture";
  const traceId = buildTraceId({ code: "oc", runId, at: baseAt });
  const record = {
    formKind: "oath",
    sourcePage: 1,
    rowIndex: 0,
    printedName: privateValue("name:17a6fb0c3906628f"),
    firstName: "Jane",
    lastName: "Doe",
    employeeSigned: true,
    officerSigned: true,
    dateSigned: "07/01/2026",
    notes: [],
    employeeId: privateValue("id:dfa73f9264a72c07"),
    matchState: "lookup-pending",
    matchSource: "llm",
    matchConfidence: 0.4,
    selected: true,
    warnings: ["LLM picked EID " + privateValue("id:dfa73f9264a72c07") + " but low confidence (0.40) — review"],
  };
  const data: StampedData = {
    archetype: "preview",
    mode: "prepare",
    formType: "oath",
    sessionId: id,
    pdfPath: "",
    pdfOriginalName: "Oath_Packet_Fixture.pdf",
    rosterPath: "",
    records: JSON.stringify([record]),
    ocrSessionId: id,
    ocrRunId: runId,
    operationWorkflow: "oath-signature",
    queueRowKind: "file",
    __id: id,
    __name: "OCR",
    __traceId: traceId,
  };
  emitTrackerRow(
    {
      workflow: "ocr",
      timestamp: baseAt.toISOString(),
      id,
      runId,
      parentRunId: fakeParentRunId,
      status: "running",
      step: "awaiting-approval",
      data,
    },
    dir,
  );
  console.log(`[seed-ocr-warnings-fixture] oath row → id=${id} runId=${runId.slice(0, 8)}… trace=${traceId}`);
}

function ecRow(): void {
  const runId = randomUUID();
  const id = "ec-warn-fixture";
  const traceId = buildTraceId({ code: "oc", runId, at: baseAt });
  const record = {
    formKind: "emergency-contact",
    sourcePage: 1,
    employee: { name: "Lee, Jordan", employeeId: "10000002" },
    emergencyContact: {
      name: "Lee, Robin",
      relationship: "Parent",
      primary: true,
      sameAddressAsEmployee: true,
    },
    notes: [],
    matchState: "lookup-pending",
    matchSource: "llm",
    matchConfidence: 0.35,
    selected: true,
    warnings: ["LLM picked EID 10000002 but low confidence (0.35) — review"],
  };
  const data: StampedData = {
    archetype: "preview",
    mode: "prepare",
    formType: "emergency-contact",
    sessionId: id,
    pdfPath: "",
    pdfOriginalName: "EC_Packet_Fixture.pdf",
    rosterPath: "",
    records: JSON.stringify([record]),
    ocrSessionId: id,
    ocrRunId: runId,
    operationWorkflow: "emergency-contact",
    queueRowKind: "file",
    __id: id,
    __name: "OCR",
    __traceId: traceId,
  };
  emitTrackerRow(
    {
      workflow: "ocr",
      timestamp: baseAt.toISOString(),
      id,
      runId,
      parentRunId: fakeParentRunId,
      status: "running",
      step: "awaiting-approval",
      data,
    },
    dir,
  );
  console.log(`[seed-ocr-warnings-fixture] EC row → id=${id} runId=${runId.slice(0, 8)}… trace=${traceId}`);
}

function standaloneOathRow(): void {
  const runId = randomUUID();
  const id = "oath-standalone-fixture";
  const traceId = buildTraceId({ code: "oc", runId, at: baseAt });
  const record = {
    formKind: "oath",
    sourcePage: 1,
    rowIndex: 0,
    printedName: "Roe, Alex",
    employeeSigned: true,
    officerSigned: true,
    dateSigned: "07/01/2026",
    notes: [],
    employeeId: "10000003",
    matchState: "lookup-pending",
    matchSource: "llm",
    matchConfidence: 0.45,
    selected: true,
    warnings: ["LLM picked EID 10000003 but low confidence (0.45) — review"],
  };
  const data: StampedData = {
    archetype: "preview",
    mode: "prepare",
    formType: "oath",
    sessionId: id,
    pdfPath: "",
    pdfOriginalName: "Oath_Standalone_Fixture.pdf",
    rosterPath: "",
    records: JSON.stringify([record]),
    ocrSessionId: id,
    ocrRunId: runId,
    queueRowKind: "file",
    __id: id,
    __name: "OCR",
    __traceId: traceId,
  };
  emitTrackerRow(
    {
      workflow: "ocr",
      timestamp: baseAt.toISOString(),
      id,
      runId,
      status: "done",
      step: "person-lookup",
      data,
    },
    dir,
  );
  console.log(`[seed-ocr-warnings-fixture] standalone oath row → id=${id} runId=${runId.slice(0, 8)}…`);
}

oathRow();
ecRow();
standaloneOathRow();

console.log(`[seed-ocr-warnings-fixture] seeded → ${dir}`);

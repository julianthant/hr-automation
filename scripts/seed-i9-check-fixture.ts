import { privateValue } from "@hr-automation/platform/private-data";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl";
import { rowsDir } from "@hr-automation/tracker/paths";
import { buildTraceId } from "@hr-automation/domain/queue-trace-id";
import { openStateDb } from "@hr-automation/tracker/state/db";
import { registerLocalFile } from "@hr-automation/tracker/files/files";
import { enqueueI9CheckMemberTasks } from "@hr-automation/operations/ocr/i9-check-results";
import type { I9PreviewRecord } from "@hr-automation/workflows/forms/i9";

const trackerDir = process.argv[2] ?? "generated/.dashboard-preview/tracker";
mkdirSync(rowsDir(trackerDir), { recursive: true });
process.env.TIMEKEEPER_NAME ||= "Julian";

const sessionId = randomUUID();
const ocrRunId = randomUUID();
const operationRunId = randomUUID();
const operationTraceId = buildTraceId({ code: "se", runId: operationRunId, at: new Date() });

const REAL_SCAN = join(process.cwd(), "data", "i9", "Xerox Scan_07102026090215.pdf");
let pdfFileId: string | undefined;
if (existsSync(REAL_SCAN)) {
  const db = openStateDb(trackerDir);
  pdfFileId = registerLocalFile(db, {
    trackerDir,
    kind: "pdf",
    mimeType: "application/pdf",
    path: REAL_SCAN,
    originalName: "i9-packet-july.pdf",
    source: "seed-i9-check-fixture",
  }).fileId;
}

function rec(over: Partial<I9PreviewRecord>): I9PreviewRecord {
  return {
    formKind: "i9 section 1",
    sourcePage: 1,
    lastName: "Doe",
    firstName: "Jane",
    middleInitial: null,
    dateOfBirth: "04/01/1998",
    ssn: privateValue("ssn:01a54629efb95228"),
    documentType: "expected",
    originallyMissing: [],
    illegible: [],
    corroboration: "unavailable",
    disputedFields: [],
    orphanSection2: false,
    notes: [],
    name: privateValue("name:17a6fb0c3906628f"),
    matchState: "resolved",
    selected: true,
    warnings: [],
    checks: [],
    ...over,
  } as I9PreviewRecord;
}

const records: I9PreviewRecord[] = [
  rec({
    name: privateValue("name:9c12f2d590ae3a2c"),
    lastName: "Sanchez",
    firstName: "Gabriel",
    dateOfBirth: "10/08/1986",
    sourcePage: 9,
    section2Page: 1,
    corroboration: "confirmed",
    ppsEid: "42529",
    ppsEidPadded: "000042529",
    rosterEmplId: "10366615",
    hireDate: "04/25/2016",
    i9SeparationDate: "2/20/2020",
  }),
  rec({
    name: privateValue("name:287220114a395683"),
    lastName: "Mihalik",
    firstName: "Joshua",
    middleInitial: "A",
    dateOfBirth: "09/23/1996",
    sourcePage: 4,
    section2Page: 3,
    corroboration: "confirmed",
    hireDate: "2/24/2016",
  }),
  rec({
    name: privateValue("name:923317d9e73ef19d"),
    lastName: "Michels",
    firstName: "Veronika",
    middleInitial: "A",
    ssn: null,
    dateOfBirth: null,
    sourcePage: 6,
    section2Page: 5,
    corroboration: "confirmed",
    ppsEid: "843182",
    ppsEidPadded: "000843182",
    hireDate: "02/10/2016",
    warnings: ["No usable SSN or mm/dd/yyyy date of birth — UCPath will be searched by name only"],
  }),
  rec({
    formKind: "i9 section 2",
    name: privateValue("name:6326f4e7d8d9fb7d"),
    lastName: "Menon",
    firstName: "Elizabeth",
    middleInitial: "C",
    ssn: null,
    dateOfBirth: null,
    sourcePage: 7,
    hireDate: "02/18/2016",
    orphanSection2: true,
    warnings: [
      'Section 2 for "' + privateValue("name:6326f4e7d8d9fb7d") + '" is in the packet but its Section 1 page is NOT — this person could not be checked against UCPath. Locate the missing Section 1 page.',
    ],
  }),
  rec({
    formKind: "i9 section 1",
    name: "",
    lastName: null,
    firstName: null,
    ssn: null,
    dateOfBirth: null,
    sourcePage: 8,
    illegible: ["lastName", "firstName", "ssn", "dateOfBirth"],
    matchState: "unresolved",
    warnings: ["Cannot check against UCPath: no legible name on this I-9 — verify the scan"],
  }),
];

const coordinatorData: Record<string, string> = {
  archetype: "operation",
  mode: "prepare",
  formType: "i9",
  queueRowKind: "file",
  pdfOriginalName: "i9-packet-july.pdf",
  ocrRunId,
  ocrSessionId: sessionId,
  operationWorkflow: "separations",
  operationKind: "i9",
  operationRunId,
  __id: `ocr-prep-${sessionId}`,
  __traceId: operationTraceId,
};

emitTrackerRow(
  {
    workflow: "separations",
    timestamp: new Date().toISOString(),
    id: `ocr-prep-${sessionId}`,
    runId: operationRunId,
    status: "running",
    step: "ocr-prep",
    data: { ...coordinatorData, ocrStatus: "running", ocrStep: "preparing" },
  },
  trackerDir,
);

emitTrackerRow(
  {
    workflow: "ocr",
    timestamp: new Date().toISOString(),
    id: sessionId,
    runId: ocrRunId,
    parentRunId: operationRunId,
    status: "done",
    step: "ocr",
    data: {
      archetype: "preview",
      mode: "prepare",
      formType: "i9",
      queueRowKind: "file",
      pdfOriginalName: "i9-packet-july.pdf",
      operationWorkflow: "separations",
      ocrSessionId: sessionId,
      ocrRunId,
      ...(pdfFileId ? { pdfFileId } : {}),
      __id: sessionId,
      __traceId: buildTraceId({ code: "ic", runId: ocrRunId, at: new Date() }),
      records: JSON.stringify(records),
    },
  },
  trackerDir,
);

const memberRunIdByItemId = new Map<string, string>();
const summary = await enqueueI9CheckMemberTasks({
  sessionId,
  ocrRunId,
  operation: { workflow: "separations", runId: operationRunId, traceId: operationTraceId },
  trackerDir,
  ensureDaemonsAndEnqueueOverride: async (_wf, inputs, _flags, opts) => {
    const runIds = opts.runIds as string[];
    const deriveItemId = opts.deriveItemId as (input: unknown) => string;
    const onPreEmitPending = opts.onPreEmitPending as (
      item: unknown,
      runId: string,
      parentRunId: string | undefined,
      itemId: string,
    ) => void;
    inputs.forEach((input, i) => {
      const { __runtimeOptions: _r, ...cleaned } = input as Record<string, unknown>;
      const itemId = deriveItemId(cleaned);
      memberRunIdByItemId.set(itemId, runIds[i]);
      onPreEmitPending(input, runIds[i], opts.parentRunId as string, itemId);
    });
    return { enqueued: inputs.length };
  },
});

function emitVerdict(
  recordIndex: number,
  data: Record<string, string>,
): void {
  const itemId = `i9-check-${sessionId}-r${recordIndex}`;
  const runId = memberRunIdByItemId.get(itemId);
  if (!runId) return;
  emitTrackerRow(
    {
      workflow: "separations",
      timestamp: new Date().toISOString(),
      id: itemId,
      runId,
      parentRunId: operationRunId,
      status: "done",
      step: "i9-check",
      data: {
        archetype: "operation-member",
        queueRowKind: "person",
        i9Check: "true",
        ocrSessionId: sessionId,
        ocrRunId,
        __id: itemId,
        ...data,
      },
    },
    trackerDir,
  );
}

emitVerdict(0, {
  name: privateValue("name:9c12f2d590ae3a2c"),
  __subject: privateValue("name:9c12f2d590ae3a2c"),
  __subjectKind: "person",
  ucpathFound: "true",
  ucpathFoundLabel: "Yes",
  eid: "10366615",
  matchedName: privateValue("name:ac8c051b0ec90614"),
  ppsEid: "42529",
  separationDate: "2/20/2020",
  i9HireDate: "04/25/2016",
  section1Present: "Yes — page 9",
  section2Present: "Yes — page 1",
  i9RetentionAction: "Shred",
});
emitVerdict(1, {
  name: privateValue("name:287220114a395683"),
  __subject: privateValue("name:287220114a395683"),
  __subjectKind: "person",
  ucpathFound: "false",
  ucpathFoundLabel: "Not found in UCPath",
  i9HireDate: "2/24/2016",
  section1Present: "Yes — page 4",
  section2Present: "Yes — page 3",
  i9RetentionAction: "Shred",
});

emitTrackerRow(
  {
    workflow: "separations",
    timestamp: new Date().toISOString(),
    id: `ocr-prep-${sessionId}`,
    runId: operationRunId,
    status: "running",
    step: "i9-check",
    data: { ...coordinatorData, ocrStatus: "members-queued", ocrStep: "i9-check" },
  },
  trackerDir,
);

console.log(`seeded I-9 check operation into ${trackerDir}:`, summary);
console.log(`OCR review row: session ${sessionId}`);

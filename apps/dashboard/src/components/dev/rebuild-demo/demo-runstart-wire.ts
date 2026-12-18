import type { ProposedStatus } from "./demo-status";
import type { DemoCommandResultState } from "./demo-commands";
import {
  DEMO_OPERATOR,
  DEMO_WORKFLOWS,
  agoSeconds,
  fmtClockSec,
  startContractToken,
  type CoordinatorShape,
  type DemoWorkflowId,
  type DemoWorkflowRef,
  type StartCapabilityWire,
  type StartMethodKind,
  type StartMethodWire,
  type StartSeparator,
  type StartValueKind,
  type SystemKey,
} from "./demo-wire";

export type SystemInstance = "prod" | "test";

export type InstanceChoice = Partial<Record<SystemKey, SystemInstance>>;

export interface SystemInstanceWire {
  label: string;
  hosts: { prod: string; test?: string };
  note: string;
}

export const DEMO_SYSTEM_INSTANCES: Record<SystemKey, SystemInstanceWire> = {
  ucpath: {
    label: "UCPath",
    hosts: { prod: "ucpath.universityofcalifornia.edu", test: "ucpath-test.universityofcalifornia.edu" },
    note: "A UCPath write on the test host files nothing real and reads a stale copy of the roster.",
  },
  kuali: {
    label: "Kuali",
    hosts: { prod: "kuali.ucsd.edu/space/HR", test: "kuali-stg.ucsd.edu/space/HR" },
    note: "Staging holds its own documents — a doc ID from production will not resolve there.",
  },
  kronos: {
    label: "Kronos",
    hosts: { prod: "kronos.ucsd.edu/timekeeping" },
    note: "No test host is provisioned.",
  },
  crm: {
    label: "CRM",
    hosts: { prod: "crm.ucsd.edu", test: "crm-uat.ucsd.edu" },
    note: "Read-only for the download workflow, so the risk of the wrong host here is a wrong answer, not a wrong write.",
  },
  servicenow: {
    label: "ServiceNow",
    hosts: { prod: "ucsd.service-now.com", test: "ucsddev.service-now.com" },
    note: "A ticket filed on the dev host is real and visible — it just goes to nobody.",
  },
  onbase: {
    label: "OnBase",
    hosts: { prod: "onbase.ucsd.edu" },
    note: "No test host is provisioned — a test run here is refused at enqueue rather than silently sent to production.",
  },
  i9: {
    label: "I-9",
    hosts: { prod: "i9.ucsd.edu" },
    note: "No test host is provisioned. The doctor's I-9 test-instance check reports the same thing.",
  },
};

export const SYSTEM_LABEL: Record<SystemKey, string> = Object.fromEntries(
  (Object.keys(DEMO_SYSTEM_INSTANCES) as SystemKey[]).map((s) => [s, DEMO_SYSTEM_INSTANCES[s].label]),
) as Record<SystemKey, string>;

export function systemHasTestInstance(system: SystemKey): boolean {
  return DEMO_SYSTEM_INSTANCES[system].hosts.test !== undefined;
}

export function systemHost(system: SystemKey, instance: SystemInstance): string {
  const spec = DEMO_SYSTEM_INSTANCES[system];
  if (instance === "prod") return spec.hosts.prod;
  const test = spec.hosts.test;
  if (!test) throw new Error(`demo wire: ${spec.label} has no test host — a test instance may not resolve to production`);
  return test;
}

export function resolveInstances(workflow: DemoWorkflowRef, choice: InstanceChoice): Record<string, SystemInstance> {
  const out: Record<string, SystemInstance> = {};
  for (const system of workflow.systems) {
    out[system] = systemHasTestInstance(system) ? (choice[system] ?? "prod") : "prod";
  }
  return out;
}

export function testSystems(workflow: DemoWorkflowRef, choice: InstanceChoice): SystemKey[] {
  return workflow.systems.filter((s) => systemHasTestInstance(s) && choice[s] === "test");
}

export type EntryProblemCode =
  | "not-an-eid"
  | "not-an-email"
  | "not-a-name"
  | "not-a-doc-id"
  | "not-a-recognized-value"
  | "duplicate-entry";

export interface EntryProblem {
  code: EntryProblemCode;
  message: string;
}

export interface ParsedEntry {
  position: number;
  raw: string;
  kind?: StartValueKind;
  problem?: EntryProblem;
  value: string;
}

const EID_RE = /^\d{8}$/;
const DOC_ID_RE = /^\d{3,6}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const NAME_RE = /^[^\d@]{2,}$/;

const PERSON_MATCH_RE = /^.+,\s*.+,\s*(?:x|\d{1,2}\/\d{1,2}\/\d{4}),\s*(?:x|\d{9})$/i;

function isPersonMatch(value: string): boolean {
  if (!PERSON_MATCH_RE.test(value)) return false;
  const parts = value.split(",").map((part) => part.trim());
  const dob = parts.at(-2);
  const ssn = parts.at(-1);
  return !(dob?.toLowerCase() === "x" && ssn?.toLowerCase() === "x");
}

const KIND_TEST_ORDER: StartValueKind[] = ["personMatch", "email", "eid", "docId", "name"];

const KIND_MATCH: Record<StartValueKind, (value: string) => boolean> = {
  email: (v) => EMAIL_RE.test(v),
  eid: (v) => EID_RE.test(v),
  docId: (v) => DOC_ID_RE.test(v),
  name: (v) => NAME_RE.test(v) && v.split(/[\s,]+/).filter(Boolean).length >= 2,
  personMatch: isPersonMatch,
};

const KIND_RULE: Record<StartValueKind, { code: EntryProblemCode; rule: string }> = {
  eid: { code: "not-an-eid", rule: "a UCPath EID is 8 digits" },
  docId: { code: "not-a-doc-id", rule: "a Kuali document ID is 3 to 6 digits" },
  email: { code: "not-an-email", rule: "a campus email looks like name@example.invalid" },
  name: { code: "not-a-name", rule: "a name needs a first and a last part" },
  personMatch: {
    code: "not-a-name",
    rule: "a match record is Last, First, DOB, SSN with x for one unavailable identifier — not both",
  },
};

function classify(value: string, accepts: readonly StartValueKind[]): StartValueKind | undefined {
  for (const kind of KIND_TEST_ORDER) {
    if (!accepts.includes(kind)) continue;
    if (KIND_MATCH[kind](value)) return kind;
  }
  return undefined;
}

export function parseEntries(
  text: string,
  accepts: readonly StartValueKind[],
  separator: StartSeparator,
): ParsedEntry[] {
  const splitter = separator === "semicolon" ? /[;\n]/ : /[,\n]/;
  const seen = new Set<string>();
  const out: ParsedEntry[] = [];

  text.split(splitter).forEach((rawToken) => {
    const raw = rawToken.trim();
    if (raw === "") return;
    const position = out.length + 1;
    const value = /^[\d\s]+$/.test(raw) ? raw.replace(/\s+/g, "") : raw.replace(/\s+/g, " ");
    const key = value.toLowerCase();

    if (seen.has(key)) {
      out.push({
        position,
        raw,
        value,
        problem: { code: "duplicate-entry", message: `“${raw}” is already on this list — one run per subject.` },
      });
      return;
    }
    seen.add(key);

    const kind = classify(value, accepts);
    if (!kind) {
      if (accepts.length === 1 && accepts[0] !== undefined) {
        const only = KIND_RULE[accepts[0]];
        out.push({ position, raw, value, problem: { code: only.code, message: `“${raw}” is not valid here — ${only.rule}.` } });
        return;
      }
      out.push({
        position,
        raw,
        value,
        problem: {
          code: "not-a-recognized-value",
          message: `“${raw}” is neither ${accepts.map((k) => KIND_RULE[k].rule).join(" nor ")}.`,
        },
      });
      return;
    }
    out.push({ position, raw, value, kind });
  });

  return out;
}

export const RESOLVED_SUBJECTS: Record<string, { name: string; eid: string }> = {
  "10084412": { name: "Maria Delgado", eid: "10084412" },
  "10091755": { name: "Rosa Iglesias", eid: "10091755" },
  "10312007": { name: "Marcus Bell", eid: "10312007" },
  "10601188": { name: "Priya Natarajan", eid: "10601188" },
  "3930": { name: "Dana Whitmore", eid: "10233470" },
  "3928": { name: "Nathan Cole", eid: "10233912" },
  "mdelgado@example.invalid": { name: "Maria Delgado", eid: "10084412" },
  "riglesias@example.invalid": { name: "Rosa Iglesias", eid: "10091755" },
  "sortiz@example.invalid": { name: "Samuel Ortiz", eid: "10517722" },
  "battistessa, johnnie": { name: "Johnnie Battistessa", eid: "10873698" },
};

export function titlePhases(entry: ParsedEntry): {
  pending: { title: string; subtitle: string };
  resolved: { title: string; subtitle: string } | null;
} {
  const hit = RESOLVED_SUBJECTS[entry.value.toLowerCase()] ?? RESOLVED_SUBJECTS[entry.value];
  return {
    pending: { title: entry.value, subtitle: entry.kind === "eid" ? `EID ${entry.value}` : TRACE_PENDING },
    resolved: hit ? { title: hit.name, subtitle: `EID ${hit.eid}` } : null,
  };
}

export type UploadAccepts = "pdf" | "spreadsheet";

export interface UploadFileFixture {
  id: string;
  fileName: string;
  kind: UploadAccepts;
  sizeLabel: string;
  pageCount: number;
}

export const UPLOAD_FILES: UploadFileFixture[] = [
  { id: "oath-summer", fileName: "Oath_Packet_Summer.pdf", kind: "pdf", sizeLabel: "1.9 MB", pageCount: 12 },
  { id: "oath-spring", fileName: "Oath_Packet_Spring.pdf", kind: "pdf", sizeLabel: "1.8 MB", pageCount: 12 },
  { id: "ec-jul", fileName: "EC_Forms_Jul25.pdf", kind: "pdf", sizeLabel: "740 KB", pageCount: 6 },
  { id: "ec-ruiz-1", fileName: "EC_Ruiz_page1.pdf", kind: "pdf", sizeLabel: "88 KB", pageCount: 1 },
  { id: "ec-ruiz-2", fileName: "EC_Ruiz_page2.pdf", kind: "pdf", sizeLabel: "84 KB", pageCount: 1 },
  { id: "signed-oath", fileName: "Signed_Oath_Delgado.pdf", kind: "pdf", sizeLabel: "212 KB", pageCount: 1 },
  { id: "i9-scan", fileName: "I9_Retention_Scan.pdf", kind: "pdf", sizeLabel: "3.1 MB", pageCount: 9 },
];

export interface ActiveStartFixture {
  workflow: DemoWorkflowId;
  subject: string;
  label: string;
  note: string;
}

export const ACTIVE_STARTS: ActiveStartFixture[] = [
  {
    workflow: "separations",
    subject: "3929",
    label: "Doc 3929",
    note: "a Separations run for this document is running now",
  },
  {
    workflow: "work-study",
    subject: "10601188",
    label: "EID 10601188",
    note: "Priya Natarajan is queued in the Work-Study panel right now",
  },
  {
    workflow: "oath-signature",
    subject: "Oath_Packet_Spring.pdf",
    label: "Oath_Packet_Spring.pdf",
    note: "an Oath Signature packet for this file is running now",
  },
];

export function activeConflictFor(workflow: DemoWorkflowId, subjects: readonly string[]): ActiveStartFixture | undefined {
  return ACTIVE_STARTS.find((a) => a.workflow === workflow && subjects.some((s) => s === a.subject));
}

export type PlanRole = "group" | "run" | "review" | "member" | "linked";

export interface EnqueuePlanRow {
  key: string;
  role: PlanRole;
  rowType: "run" | "group" | "member";
  containment?: "member" | "linked" | "rejected";
  title: string;
  subtitle: string;
  panel: string;
  bornAs: ProposedStatus | "not yet created";
  note?: string;
}

export interface EnqueuePlan {
  headline: string;
  rows: EnqueuePlanRow[];
  decisions: string[];
  warnings: string[];
}

const TRACE_PENDING = "trace id assigned at enqueue";

const pages = (n: number) => `${n} page${n === 1 ? "" : "s"}`;

export interface StartSubject {
  workflow: DemoWorkflowRef;
  method: StartMethodWire;
  entries?: ParsedEntry[];
  files?: UploadFileFixture[];
}

export function deriveStartPlan(subject: StartSubject): EnqueuePlan {
  switch (subject.method.kind) {
    case "typed":
      return deriveTypedPlan(subject.workflow, subject.entries ?? []);
    case "bare":
      return deriveBarePlan(subject.workflow);
    case "spreadsheet":
      return {
        headline: "The intake derives this plan, not the modal",
        rows: [],
        decisions: [
          "A spreadsheet becomes N runs only after a header row, an operator-built column mapping and a per-cell accept-or-reject on every row. Nothing about the shape of that is knowable from the grid alone.",
        ],
        warnings: [],
      };
    case "upload": {
      const files = subject.files ?? [];
      if (!files[0]) return emptyPlan("No document picked — nothing to start");
      if (files.some(file => !Number.isSafeInteger(file.pageCount) || file.pageCount < 1)) return emptyPlan("Invalid page count");
      const method = subject.method;
      if (method.merge) {
        const total = files.reduce((n, f) => n + f.pageCount, 0);
        const merged = deriveDocumentPlan(subject.workflow, method.coordinator, {
          title: files.length === 1 ? files[0].fileName : `${files.length} files merged`,
          pageCount: total,
          documentNoun: method.documentNoun,
          source: files.length === 1 ? undefined : files.map((f) => f.fileName).join(" + "),
          linkedPanel: method.linkedPanel,
          linkedNoun: method.linkedNoun,
        });
        if (files.length > 1) {
          merged.decisions = [
            `OnBase imports ONE file, so these ${files.length} PDFs are merged into a single ${pages(total)} document before anything is read. That is one run, not ${files.length}.`,
            ...merged.decisions,
          ];
        }
        return merged;
      }
      const perFile = files.map(file => deriveDocumentPlan(subject.workflow, method.coordinator, {
        title: file.fileName,
        pageCount: file.pageCount,
        documentNoun: method.documentNoun,
        keyPrefix: file.id,
        linkedPanel: method.linkedPanel,
        linkedNoun: method.linkedNoun,
      }));
      if (!perFile[0]) return emptyPlan("No document picked — nothing to start");
      if (perFile.length === 1) return perFile[0];
      return {
        headline: `${perFile.length} independent starts · ${pages(files.reduce((n, f) => n + f.pageCount, 0))} in total`,
        rows: perFile.flatMap((p) => p.rows),
        decisions: [
          `Each file is its own run. Nothing merges them and nothing groups them together — ${files.length} documents are ${files.length} separate pieces of work with ${files.length} separate receipts.`,
          ...perFile[0].decisions,
        ],
        warnings: [],
      };
    }
  }
}

function emptyPlan(headline: string): EnqueuePlan {
  return { headline, rows: [], decisions: [], warnings: [] };
}

function deriveBarePlan(workflow: DemoWorkflowRef): EnqueuePlan {
  return {
    headline: "1 Run Row",
    rows: [
      {
        key: "run",
        role: "run",
        rowType: "run",
        title: workflow.label,
        subtitle: TRACE_PENDING,
        panel: workflow.label,
        bornAs: "queued",
        note: "One row, no subject. It is titled with the workflow because there is nothing else true to title it with.",
      },
    ],
    decisions: ["A start with no subject is still a run: it gets its own row, its own trace id and its own receipt, like everything else."],
    warnings: [],
  };
}

interface DocumentPlanInput {
  title: string;
  pageCount: number;
  documentNoun: string;
  source?: string;
  keyPrefix?: string;
  linkedPanel?: DemoWorkflowId;
  linkedNoun?: string;
}

function deriveDocumentPlan(
  workflow: DemoWorkflowRef,
  coordinator: CoordinatorShape,
  input: DocumentPlanInput,
): EnqueuePlan {
  const ocr = DEMO_WORKFLOWS.ocr;
  const k = (name: string) => (input.keyPrefix ? `${input.keyPrefix}-${name}` : name);
  const linkedPanel = input.linkedPanel ? DEMO_WORKFLOWS[input.linkedPanel].label : workflow.label;
  const linkedNoun = input.linkedNoun ?? "linked children";

  if (coordinator === "review-only") {
    return {
      headline: `1 Review Run Row · ${pages(input.pageCount)}`,
      rows: [
        {
          key: k("review"),
          role: "review",
          rowType: "run",
          title: input.title,
          subtitle: TRACE_PENDING,
          panel: ocr.label,
          bornAs: "queued",
          note: input.source ? `${input.source}. Reads the document and stops at a read-only review.` : "Reads the document and stops at a read-only review.",
        },
      ],
      decisions: ["A standalone review has no approve flow — approval is delegation, and nothing delegated this run."],
      warnings: [],
    };
  }

  if (coordinator === "single-run") {
    return {
      headline: `1 Run Row · ${pages(input.pageCount)}`,
      rows: [
        {
          key: k("run"),
          role: "run",
          rowType: "run",
          title: input.title,
          subtitle: TRACE_PENDING,
          panel: workflow.label,
          bornAs: "queued",
          note: "One row walks the whole document: OCR prep → your approval → wait for signatures → file the ticket.",
        },
        {
          key: k("linked"),
          role: "linked",
          rowType: "run",
          containment: "linked",
          title: linkedNoun,
          subtitle: "each keeps its own row and its own trace id",
          panel: linkedPanel,
          bornAs: "not yet created",
          note: `Created at approval, in the ${linkedPanel} panel — how many depends on what the review reads off the document. The row above shows a chip that jumps there; it never nests them and never counts them as members.`,
        },
      ],
      decisions: [
        "D6 — Oath Upload stays ONE Run Row. Its signers are `linked`, not members: they live in the Oath Signature panel, are never nested under this row, and are never removed from their own panel.",
      ],
      warnings: [],
    };
  }

  return {
    headline: `1 Group Row · ${pages(input.pageCount)}`,
    rows: [
      {
        key: k("group"),
        role: "group",
        rowType: "group",
        title: input.title,
        subtitle: TRACE_PENDING,
        panel: workflow.label,
        bornAs: "running",
        note: `The ${input.documentNoun}${input.source ? ` (${input.source})` : ""}. Its count badge stays empty until the review reads the pages — then it shows “N people extracted”, and flips to “N people” when the members are fanned out. Nobody knows N before the pages are read.`,
      },
      {
        key: k("review"),
        role: "review",
        rowType: "run",
        containment: "linked",
        title: `Review — ${input.title}`,
        subtitle: TRACE_PENDING,
        panel: ocr.label,
        bornAs: "queued",
        note: "The delegated review keeps its OWN row in the OCR panel; the packet carries a link to it, never a copy.",
      },
      {
        key: k("members"),
        role: "member",
        rowType: "member",
        containment: "member",
        title: "One per person the review reads",
        subtitle: "created when the review releases them, never before",
        panel: workflow.label,
        bornAs: "not yet created",
        note:
          workflow.id === "i9-check"
            ? "Created when the review completes — an I-9 check has nothing to approve, so the review finishes itself and fans out."
            : "Created when you approve the review. Nothing is fanned out before then.",
      },
    ],
    decisions: [
      "A document upload is always a Group Row, even for one person (D2/D14) — a group of one that looked like a Run Row would make the next fan-out look like a new object.",
      "The delegated review keeps its own Run Row in the OCR panel (D4); the packet links to it rather than duplicating it.",
    ],
    warnings: [],
  };
}

export function deriveTypedPlan(workflow: DemoWorkflowRef, entries: ParsedEntry[]): EnqueuePlan {
  const valid = entries.filter((e) => !e.problem);
  const rows: EnqueuePlanRow[] = [];

  if (valid.length > 1) {
    rows.push({
      key: "group",
      role: "group",
      rowType: "group",
      title: `${valid.length} ${workflow.label.toLowerCase()} runs`,
      subtitle: TRACE_PENDING,
      panel: workflow.label,
      bornAs: "queued",
      note: "A typed list of more than one mints a Group Row; the anchor carries the count, not a title.",
    });
  }

  for (const entry of valid) {
    const resolved = RESOLVED_SUBJECTS[entry.value.toLowerCase()] ?? RESOLVED_SUBJECTS[entry.value];
    rows.push({
      key: `entry-${entry.position}`,
      role: valid.length > 1 ? "member" : "run",
      rowType: valid.length > 1 ? "member" : "run",
      containment: valid.length > 1 ? "member" : undefined,
      title: entry.value,
      subtitle: entry.kind === "eid" ? `EID ${entry.value}` : TRACE_PENDING,
      panel: workflow.label,
      bornAs: "queued",
      note: resolved ? `Resolves to ${resolved.name}` : "Nobody has looked this subject up yet — the title stays as typed.",
    });
  }

  return {
    headline: valid.length > 1 ? `1 Group Row · ${valid.length} members` : valid.length === 1 ? "1 Run Row" : "Nothing — no valid entry",
    rows,
    decisions:
      valid.length > 1
        ? ["More than one typed value mints a Group Row (S5); each value becomes a Member Row under it."]
        : ["A single typed value mints a Run Row — no group, no anchor."],
    warnings: entries.some((e) => e.problem)
      ? [`${entries.filter((e) => e.problem).length} typed value(s) will not be enqueued — fix or remove them first.`]
      : [],
  };
}

export type EnqueuePolicy = "reject-active" | "supersede-active" | "allow-parallel";

export const ENQUEUE_POLICY_LABEL: Record<EnqueuePolicy, string> = {
  "reject-active": "Refuse if one is already running",
  "supersede-active": "Supersede the one already running",
  "allow-parallel": "Run alongside it",
};

export interface DemoEnqueueResult {
  id: string;
  state: DemoCommandResultState;
  headline: string;
  detail: string;
  code?: string;
  expectedContract?: string;
  serverContract?: string;
  created?: EnqueuePlanRow[];
  clock: string;
  requestedBy: string;
  dryRun: boolean;
  testSystems: SystemKey[];
}

export interface EnqueueRequest {
  workflow: DemoWorkflowId;
  expectedContract: string;
  method: StartMethodKind;
  plan: EnqueuePlan;
  policy: EnqueuePolicy;
  dryRun: boolean;
  duplicateCheck?: boolean;
  crmCheck?: boolean;
  instances: InstanceChoice;
  choices?: Record<string, string>;
  scopeLabel?: string;
  activeConflictSubject?: string;
  tick?: number;
}

export const SERVER_CONTRACT_TOKEN: Partial<Record<DemoWorkflowId, string>> = {
  "i9-check": startContractToken(DEMO_WORKFLOWS["i9-check"], DEMO_WORKFLOWS["i9-check"].version + 1),
};

export function serverContractToken(workflow: DemoWorkflowRef): string {
  return SERVER_CONTRACT_TOKEN[workflow.id] ?? startContractToken(workflow);
}

let sequence = 0;

export function resetEnqueueSequence(): void {
  sequence = 0;
}

export function submitDemoEnqueue(req: EnqueueRequest): DemoEnqueueResult {
  const workflow = DEMO_WORKFLOWS[req.workflow];
  sequence += 1;
  const test = testSystems(workflow, req.instances);
  const base = {
    id: `enq-${sequence}`,
    clock: fmtClockSec(agoSeconds(-(req.tick ?? 0))),
    requestedBy: DEMO_OPERATOR,
    dryRun: req.dryRun,
    testSystems: test,
  };

  const serverContract = serverContractToken(workflow);
  if (serverContract !== req.expectedContract) {
    return {
      ...base,
      state: "conflict",
      expectedContract: req.expectedContract,
      serverContract,
      headline: "Conflict — this form was built against an older START CONTRACT",
      detail: `You filled in the ${workflow.label} form built against contract ${req.expectedContract}; the server serves ${serverContract}. NOTHING was enqueued. The run's SHAPE moved — a step or a field this form does not know about — so reload the form and check every value again. (A reworded label would not have done this: only a shape change moves the contract.)`,
    };
  }

  if (req.activeConflictSubject && req.policy === "reject-active") {
    return {
      ...base,
      state: "rejected",
      code: "active-run-exists",
      headline: "Rejected — something is already running for this subject",
      detail: `${req.activeConflictSubject} already has an active ${workflow.label} run. Under “${ENQUEUE_POLICY_LABEL["reject-active"]}” nothing was enqueued. Open the active run, or switch the policy to supersede it — but a second parallel run against the same person is how one gets filed twice.`,
    };
  }

  if (req.plan.rows.length === 0) {
    return {
      ...base,
      state: "rejected",
      code: "nothing-to-start",
      headline: "Rejected — this start would create nothing",
      detail: "There is no valid subject on this form, so there is no row to create. Nothing was enqueued.",
    };
  }

  const superseded = req.activeConflictSubject && req.policy === "supersede-active";
  const parallel = req.activeConflictSubject && req.policy === "allow-parallel";

  const scope = req.scopeLabel ?? `${req.plan.rows.filter((r) => r.role === "member" || r.role === "run").length} subject(s)`;
  const dryNote = req.dryRun
    ? " This is a DRY RUN: every read happens for real, nothing is written to any system, and the row carries a dry-run chip so it can never be mistaken for a filing."
    : "";
  const dupeNote = req.duplicateCheck ? " A duplicate check runs first — if this document has already been filed for this person the run refuses rather than filing it twice." : "";
  const crmNote = req.workflow === "person-lookup"
    ? req.crmCheck
      ? " CRM cross-check is enabled for this run."
      : " CRM cross-check is disabled for this run."
    : "";
  const testNote = test.length ? ` Targeting the TEST instance of ${test.map((s) => SYSTEM_LABEL[s]).join(", ")} — the row carries a test badge.` : "";
  const policyNote = superseded
    ? ` The active run for ${req.activeConflictSubject} was superseded and left the queue; it keeps its receipt.`
    : parallel
      ? ` A second run for ${req.activeConflictSubject} is now running alongside the first — both will write.`
      : "";

  return {
    ...base,
    state: "applied",
    headline: req.dryRun ? "Dry run enqueued" : "Run enqueued",
    detail: `${req.plan.headline} for ${scope}.${policyNote}${dryNote}${dupeNote}${crmNote}${testNote}`,
    created: req.plan.rows.filter((r) => r.bornAs !== "not yet created"),
  };
}

export type { StartCapabilityWire, StartMethodWire, StartMethodKind };

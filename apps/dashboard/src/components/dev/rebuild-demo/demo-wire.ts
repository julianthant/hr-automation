import type { ProposedStatus } from "./demo-status";
import type { DemoRow, DemoRowSpec } from "./demo-data";

export const DEMO_DAY = "2026-07-25";

export const DEMO_NOW = `${DEMO_DAY}T14:26:00`;

export const DEMO_NOW_MS = Date.parse(DEMO_NOW);

export interface AppVersion {
  major: number;
  minor: number;
}

export const DEMO_APP_VERSION_PARTS: AppVersion = { major: 3, minor: 1 };

export function fmtAppVersion(version: AppVersion): string {
  return `${version.major}.${version.minor}`;
}

export function appVersionTag(version: AppVersion): string {
  return `app ${fmtAppVersion(version)}`;
}

export const DEMO_APP_VERSION = fmtAppVersion(DEMO_APP_VERSION_PARTS);

export const DEMO_OPERATOR = "local-operator";

export function at(clock: string): string {
  return `${DEMO_DAY}T${clock}`;
}

export function demoNowMs(tick = 0): number {
  return DEMO_NOW_MS + tick * 1000;
}

const CLOCK_RE = /T(\d{2}):(\d{2}):(\d{2})/;

export function fmtClock(iso: string): string {
  const m = CLOCK_RE.exec(iso);
  if (!m) throw new Error(`demo wire: not a demo instant: ${iso}`);
  const h = Number(m[1]);
  const suffix = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

export function fmtClockSec(iso: string): string {
  const m = CLOCK_RE.exec(iso);
  if (!m) throw new Error(`demo wire: not a demo instant: ${iso}`);
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]}:${m[3]}`;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export function plusSeconds(iso: string, sec: number): string {
  const d = new Date(Date.parse(iso) + sec * 1000);
  return `${DEMO_DAY}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function agoSeconds(sec: number): string {
  return plusSeconds(DEMO_NOW, -sec);
}

export function traceClock(iso: string): string {
  const m = CLOCK_RE.exec(iso);
  if (!m) throw new Error(`demo wire: not a demo instant: ${iso}`);
  return `${m[1]}${m[2]}${m[3]}`;
}

export function secondsBetween(from: string, to: string): number {
  return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
}

export function secondsSince(from: string, tick = 0): number {
  return Math.max(0, Math.round((demoNowMs(tick) - Date.parse(from)) / 1000));
}

export function fmtElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${sec % 60}s`;
  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
}

export function plural(n: number, singular: string, pluralForm?: string): string {
  return `${n} ${n === 1 ? singular : (pluralForm ?? `${singular}s`)}`;
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDayLabel(iso: string): string {
  const d = new Date(Date.parse(iso));
  return `${WEEKDAY[d.getDay()]}, ${MONTH[d.getMonth()]} ${d.getDate()}`;
}

export type SystemKey = "kuali" | "ucpath" | "kronos" | "crm" | "servicenow" | "onbase" | "i9";

export type DemoWorkflowId =
  | "separations"
  | "onboarding"
  | "person-lookup"
  | "i9-lookup"
  | "work-study"
  | "kronos-pay-rule"
  | "ocr"
  | "oath-signature"
  | "oath-upload"
  | "emergency-contact"
  | "onbase"
  | "i9-check"
  | "crm-doc-download"
  | "sharepoint-download"
  | "old-kronos-reports";

export type DemoWorkflowCategory = string;

export const DEMO_CATEGORY_ORDER: readonly string[] = [
  "Onboarding",
  "OnBase",
  "Separations",
  "Work Study",
  "Payroll",
  "Timekeeping",
  "Search",
  "Utils",
];

export const DEMO_CATEGORY_OTHER = "Other";

export interface MemberOutcomeSpec {
  key: string;
  label: string;
  tone: "danger" | "warn" | "neutral" | "quiet";
  meaning: string;
}

export type StartValueKind = "eid" | "name" | "email" | "docId" | "personMatch";

export const START_VALUE_NOUN: Record<StartValueKind, { one: string; many: string }> = {
  eid: { one: "EID", many: "EIDs" },
  name: { one: "name", many: "names" },
  email: { one: "campus email", many: "campus emails" },
  docId: { one: "Kuali doc ID", many: "Kuali doc IDs" },
  personMatch: { one: "person match", many: "person matches" },
};

export type StartSeparator = "comma" | "semicolon";

export const START_SEPARATOR: Record<StartSeparator, { char: string; label: string }> = {
  comma: { char: ",", label: "comma-separated" },
  semicolon: { char: ";", label: "semicolon-separated" },
};

export type StartFileKind = "pdf" | "spreadsheet";

export type CoordinatorShape = "packet-group" | "single-run" | "review-only";

export interface TypedStartMethod {
  kind: "typed";
  label: string;
  accepts: StartValueKind[];
  separator: StartSeparator;
  placeholder: string;
  parserLabel: string;
  note: string;
  visibleWhen?: { choice: string; equals: string[] };
  examples?: { key: string; label: string; values: string[]; note: string }[];
}

export interface UploadStartMethod {
  kind: "upload";
  label: string;
  accepts: StartFileKind[];
  multiFile: boolean;
  merge: boolean;
  documentNoun: string;
  coordinator: CoordinatorShape;
  linkedPanel?: DemoWorkflowId;
  linkedNoun?: string;
  note: string;
}

export interface SpreadsheetStartMethod {
  kind: "spreadsheet";
  label: string;
  note: string;
}

export interface BareStartMethod {
  kind: "bare";
  label: string;
  note: string;
}

export type StartMethodWire =
  | TypedStartMethod
  | UploadStartMethod
  | SpreadsheetStartMethod
  | BareStartMethod;

export type StartMethodKind = StartMethodWire["kind"];

export interface StartChoiceOptionWire {
  value: string;
  label: string;
  note?: string;
  unavailable?: string;
}

export interface StartChoiceWire {
  key: string;
  label: string;
  note?: string;
  options: StartChoiceOptionWire[];
  defaultValue: string;
  locked?: boolean;
  lockedReason?: string;
  visibleWhen?: { choice: string; equals: string[] };
  methods?: StartMethodKind[];
}

export interface StartFlagWire {
  key: "dryRun" | "duplicateCheck" | "crmCheck";
  label: string;
  note: string;
  methods?: StartMethodKind[];
  defaultWhen?: { choice: string; equals: string[] };
}

export interface StartReplacementInputWire {
  key: string;
  label: string;
  placeholder: string;
  inputKind: "text" | "id" | "date" | "select";
  options?: { value: string; label: string }[];
}

export interface StartTimelineStepWire {
  key: string;
  label: string;
  system: string;
  outcome: string;
  locked?: boolean;
  lockedReason?: string;
  replacementInputs?: StartReplacementInputWire[];
}

export interface StartTimelineWire {
  note: string;
  steps: StartTimelineStepWire[];
}

export interface StartCapabilityWire {
  methods: StartMethodWire[];
  choices: StartChoiceWire[];
  flags: StartFlagWire[];
  note: string;
  timeline?: StartTimelineWire;
}

function dryRunFlag(methods?: StartMethodKind[]): StartFlagWire {
  return {
    key: "dryRun",
    label: "Dry run",
    note: "Reads everything for real and writes nothing, anywhere. The row carries a dry-run chip for its whole life, so it can never be mistaken for a filing.",
    methods,
  };
}

function crmCheckFlag(): StartFlagWire {
  return {
    key: "crmCheck",
    label: "Check CRM too",
    note: "Cross-checks the identity and reads CRM dates. Search defaults on; Match defaults off unless the operator enables it.",
    defaultWhen: { choice: "mode", equals: ["search"] },
  };
}

const DUPLICATE_CHECK_FLAG: StartFlagWire = {
  key: "duplicateCheck",
  label: "Check for a duplicate first",
  note: "Refuses the start if this document has already been filed for this person, instead of filing it twice.",
};

export interface RosterFileWire {
  path: string;
  sizeLabel: string;
  modifiedLabel: string;
}

export const DEMO_ROSTER_FILES: [RosterFileWire, ...RosterFileWire[]] = [
  { path: "UCSD_Roster_2026-07-25.xlsx", sizeLabel: "1.2 MB", modifiedLabel: "Jul 25, 6:02 AM" },
  { path: "UCSD_Roster_2026-07-18.xlsx", sizeLabel: "1.2 MB", modifiedLabel: "Jul 18, 6:01 AM" },
  { path: "RRSS_OT_Elections_2026-07-01.csv", sizeLabel: "34 KB", modifiedLabel: "Jul 1, 9:40 AM" },
];

export const ROSTER_LATEST = "latest";

const OCR_FORM_TYPE_OPTIONS: StartChoiceOptionWire[] = [
  { value: "oath", label: "Oath signature", note: "Approving signs each oath in UCPath and files one ServiceNow ticket for the document." },
  { value: "emergency-contact", label: "Emergency contact", note: "Approving fills each person's emergency contact in UCPath." },
  { value: "onbase-emergency-contact", label: "OnBase Emergency Contact", note: "Approving files each page under its person's record in OnBase." },
  { value: "verify", label: "Verify (mixed)", note: "A read-only completeness report. There is no approve step, so nothing is released." },
  { value: "i9", label: "I-9 (UCPath check)", note: "No approve gate: the review completes itself and fans out one UCPath check per person." },
];

const PERSON_LOOKUP_MODE_OPTIONS: StartChoiceOptionWire[] = [
  { value: "search", label: "Search", note: "Person Org lookup by EID or name; CRM is checked by default." },
  { value: "match", label: "Match", note: "HR-Tasks rehire check by legal name plus DOB and/or SSN; CRM is off by default." },
];

const ONBASE_DOC_TYPE_OPTIONS: StartChoiceOptionWire[] = [
  { value: "X_HR_Emergency Contact", label: "Emergency Contact", note: "Personnel Records — the one type wired end to end today." },
  ...([
    ["X_HR_Benefits", "Benefits", "Payroll Records"],
    ["X_HR_Taxes", "Taxes", "Payroll Records"],
    ["X_HR_Awards and Honors", "Awards and Honors", "Personnel Records"],
    ["X_HR_Certifications and Licenses", "Certifications and Licenses", "Personnel Records"],
    ["X_HR_Disciplinary", "Disciplinary", "Personnel Records"],
    ["X_HR_Education", "Education", "Personnel Records"],
    ["X_HR_Employee Relations", "Employee Relations", "Personnel Records"],
    ["X_HR_General Correspondence", "General Correspondence", "Personnel Records"],
    ["X_HR_Hiring", "Hiring", "Personnel Records"],
    ["X_HR_Job Description", "Job Description", "Personnel Records"],
    ["X_HR_Labor Relations", "Labor Relations", "Personnel Records"],
    ["X_HR_Leaves", "Leaves", "Personnel Records"],
    ["X_HR_Miscellaneous", "Miscellaneous", "Personnel Records"],
    ["X_HR_Performance Evaluations", "Performance Evaluations", "Personnel Records"],
    ["X_HR_Personnel Document", "Personnel Document", "Personnel Records"],
    ["X_HR_Salary", "Salary", "Personnel Records"],
    ["X_HR_Separation", "Separation", "Personnel Records"],
    ["X_HR_Service Credit", "Service Credit", "Personnel Records"],
    ["X_HR_Staff Volunteers", "Staff Volunteers", "Personnel Records"],
    ["X_HR_Telecommuting", "Telecommuting", "Personnel Records"],
    ["X_HR_Timekeeping", "Timekeeping", "Personnel Records"],
    ["X_HR_Training", "Training", "Personnel Records"],
    ["X_HR_Work Schedule", "Work Schedule", "Personnel Records"],
  ] satisfies [string, string, string][]).map(([value, label, group]) => ({
    value,
    label,
    note: group,
    unavailable: "no OCR form spec and no import mapping yet — it is in OnBase, it is not wired here",
  })),
];

function workerChoice(visibleWhen?: StartChoiceWire["visibleWhen"], methods?: StartMethodKind[]): StartChoiceWire {
  return {
    key: "workers",
    label: "Automation workers",
    note: "How many browsers work this start in parallel. Every worker needs its own authenticated session.",
    defaultValue: "auto",
    visibleWhen,
    methods,
    options: [
      { value: "auto", label: "Auto", note: "as many as the daemon pool already has warm" },
      ...["1", "2", "4", "6", "8"].map((n) => ({ value: n, label: n })),
    ],
  };
}

function rosterChoices(scope: { visibleWhen?: StartChoiceWire["visibleWhen"]; methods?: StartMethodKind[] } = {}): StartChoiceWire[] {
  const { visibleWhen, methods } = scope;
  return [
    {
      key: "rosterSource",
      label: "Roster",
      note: "The roster is how a name read off paper becomes an EID without a lookup per person.",
      defaultValue: "existing",
      visibleWhen,
      methods,
      options: [
        { value: "existing", label: "Use a roster already on disk" },
        { value: "wait", label: "Wait for the queued SharePoint download", note: "a download is already queued — this start waits for it instead of starting a second one" },
        { value: "download", label: "Download a fresh roster from SharePoint", note: "delegates a SharePoint Download run and waits for it to land" },
        { value: "none", label: "No roster", note: "every record resolves by person lookup instead: slower, and a name that resolves to nobody stays unresolved" },
      ],
    },
    {
      key: "rosterFile",
      label: "Roster file",
      note: "Tracking the latest re-reads whichever file is newest at run time; pinning one runs against exactly that file.",
      defaultValue: ROSTER_LATEST,
      visibleWhen: { choice: "rosterSource", equals: ["existing"] },
      methods,
      options: [
        { value: ROSTER_LATEST, label: `Track the latest · ${DEMO_ROSTER_FILES[0].path}` },
        ...DEMO_ROSTER_FILES.map((r) => ({ value: r.path, label: r.path, note: `${r.sizeLabel} · modified ${r.modifiedLabel}` })),
      ],
    },
  ];
}

function lockedFormType(value: string, reason: string): StartChoiceWire {
  const option = OCR_FORM_TYPE_OPTIONS.find((o) => o.value === value);
  if (!option) throw new Error(`demo wire: no OCR form spec "${value}"`);
  return {
    key: "formType",
    label: "Form type",
    locked: true,
    lockedReason: reason,
    defaultValue: value,
    options: [option],
    note: option.note,
  };
}

export type CapabilityKey =
  | "startable"
  | "dryRun"
  | "roster"
  | "workers"
  | "presets"
  | "duplicateCheck"
  | "multiFile"
  | "merge"
  | "subSelections"
  | "memberOutcomes"
  | "delegation"
  | "systemWrite";

export interface CapabilityAbsenceWire {
  state: "not-applicable" | "not-built";
  reason: string;
}

export type CapabilityAbsences = Partial<Record<CapabilityKey, CapabilityAbsenceWire>>;

const NO_MEMBERS: CapabilityAbsenceWire = {
  state: "not-applicable",
  reason: "This workflow does not fan out — it has one row and no members, so there is no member outcome to answer with.",
};
const NO_UPLOAD_MULTI: CapabilityAbsenceWire = {
  state: "not-applicable",
  reason: "It is not started from a file, so there is no second file to pick.",
};
const NO_UPLOAD_MERGE: CapabilityAbsenceWire = {
  state: "not-applicable",
  reason: "It is not started from a file, so there is nothing to merge.",
};
const NO_DUP_CHECK: CapabilityAbsenceWire = {
  state: "not-built",
  reason: "The duplicate check is wired for Oath Upload's ServiceNow filing only. The same shape would apply here and is not built.",
};
const NO_PRESET: CapabilityAbsenceWire = {
  state: "not-applicable",
  reason: "Every step of this workflow is load-bearing — there is no subset of them that is a coherent run, so there is nothing for a preset to skip.",
};
const NO_ROSTER_TYPED: CapabilityAbsenceWire = {
  state: "not-applicable",
  reason: "The start already carries the identifier, so there is no name that needs a roster to become an employee ID.",
};
const NO_DELEGATION: CapabilityAbsenceWire = {
  state: "not-applicable",
  reason: "It does the whole job itself — no part of this workflow is another workflow's work.",
};

export interface DemoWorkflowRef {
  id: DemoWorkflowId;
  code: string;
  label: string;
  category: DemoWorkflowCategory;
  version: number;
  minorVersion?: number;
  systems: SystemKey[];
  memberOutcomes?: MemberOutcomeSpec[];
  start?: StartCapabilityWire;
  notStartable?: string;
  absences?: CapabilityAbsences;
}

const I9_MEMBER_OUTCOMES: MemberOutcomeSpec[] = [
  {
    key: "found",
    label: "Found",
    tone: "quiet",
    meaning: "Matched one active UCPath person, and both I-9 sections were located in the packet.",
  },
  {
    key: "not-found",
    label: "Not found",
    tone: "danger",
    meaning: "UCPath returned no person for this name or EID. The roster row is left unmatched.",
  },
  {
    key: "unsure",
    label: "Unsure",
    tone: "warn",
    meaning: "More than one active UCPath person matches this name — the run is stopped until you pick one.",
  },
  {
    key: "incomplete",
    label: "Incomplete",
    tone: "warn",
    meaning: "The person was found, but a section of their I-9 is missing from the packet and has been flagged.",
  },
  {
    key: "not-searchable",
    label: "Not searchable",
    tone: "quiet",
    meaning: "The page carries no name to search on, so no check was ever possible for it.",
  },
];

const PERSON_LOOKUP_MEMBER_OUTCOMES: MemberOutcomeSpec[] = [
  {
    key: "resolved",
    label: "Resolved",
    tone: "quiet",
    meaning: "Matched exactly one active UCPath person, and their EID is in the next column.",
  },
  {
    key: "separated",
    label: "Separated",
    tone: "warn",
    meaning: "The person exists in UCPath, but their HR status is inactive — they no longer work here, so anything downstream of this lookup is blocked.",
  },
  {
    key: "not-found",
    label: "Not found",
    tone: "danger",
    meaning: "UCPath returned nobody for this name or EID. Whatever asked for the lookup cannot proceed until the input is corrected.",
  },
  {
    key: "matched",
    label: "Matched",
    tone: "quiet",
    meaning: "HR-Tasks found one existing UCPath identity for the supplied legal name and hard identifier.",
  },
  {
    key: "no-match",
    label: "No match",
    tone: "danger",
    meaning: "HR-Tasks definitively found no existing UCPath identity for the supplied criteria.",
  },
  {
    key: "ambiguous",
    label: "Ambiguous",
    tone: "warn",
    meaning: "The criteria returned more than one plausible UCPath identity, so the operator must resolve the person.",
  },
];

export const DEMO_WORKFLOWS: Record<DemoWorkflowId, DemoWorkflowRef> = {
  separations: {
    id: "separations",
    code: "se",
    label: "Separations",
    category: "Separations",
    version: 7,
    minorVersion: 2,
    systems: ["kuali", "ucpath", "kronos"],
    start: {
      note: "Files one separation per Kuali document — the UCPath transaction, the Kuali finalization and the Kronos pay-rule change.",
      methods: [
        {
          kind: "typed",
          label: "Kuali doc IDs",
          accepts: ["docId"],
          separator: "comma",
          placeholder: "3930, 3929",
          parserLabel: "Kuali document IDs, comma-separated — 3 to 6 digits each",
          note: "One run per document. The person's name is unknown until Kuali is read, so the row is titled with the doc ID until then.",
          examples: [
            { key: "two", label: "Two separations", values: ["3930", "3928"], note: "two typed doc IDs under one Group Row" },
            { key: "bad", label: "With a bad doc ID", values: ["3930", "39-30", "3928"], note: "entry validation refuses the line before anything is enqueued" },
            { key: "active", label: "One already running", values: ["3930", "3929"], note: "3929 already has an active Separations run — the server rejects it" },
          ],
        },
      ],
      choices: [
        {
          key: "preset",
          label: "Run mode",
          note: "A preset skips steps. It never changes what the remaining steps do.",
          defaultValue: "full",
          options: [
            { value: "full", label: "Full run", note: "every step: Kuali finalization, the UCPath transaction and the Kronos pay rule" },
            { value: "transactions-only", label: "Transactions only", note: "skips the Kuali finalization and the Kronos pay-rule step — files the UCPath transaction and stops" },
          ],
        },
        workerChoice(),
      ],
      flags: [dryRunFlag()],
      timeline: {
        note: "The full run resolves every downstream value. Turn off a step only when you already have the values it would have supplied.",
        steps: [
          {
            key: "kuali-extraction",
            label: "Read the separation",
            system: "Kuali",
            outcome: "Employee, dates and termination details",
            replacementInputs: [
              { key: "employeeName", label: "Employee name", placeholder: "Last, First", inputKind: "text" },
              { key: "eid", label: "Confirmed EID", placeholder: "10000000", inputKind: "id" },
              { key: "lastDayWorked", label: "Last day worked", placeholder: "MM/DD/YYYY", inputKind: "date" },
              { key: "separationDate", label: "Separation date", placeholder: "MM/DD/YYYY", inputKind: "date" },
              {
                key: "terminationType",
                label: "Termination type",
                placeholder: "Choose one",
                inputKind: "select",
                options: [
                  { value: "voluntary", label: "Voluntary" },
                  { value: "involuntary", label: "Involuntary" },
                ],
              },
            ],
          },
          {
            key: "identity-check",
            label: "Verify the employee",
            system: "UCPath",
            outcome: "A confirmed person and EID",
            replacementInputs: [
              { key: "eid", label: "Confirmed EID", placeholder: "10000000", inputKind: "id" },
            ],
          },
          {
            key: "transaction-check",
            label: "Check for an existing termination",
            system: "UCPath",
            outcome: "A duplicate-safe transaction path",
            locked: true,
            lockedReason: "Safety gate: always runs before a new transaction",
          },
          {
            key: "ucpath-job-summary",
            label: "Read job details",
            system: "UCPath",
            outcome: "Department and payroll code",
            replacementInputs: [
              { key: "department", label: "Department", placeholder: "Department name", inputKind: "text" },
              { key: "payrollCode", label: "Payroll code", placeholder: "Payroll code", inputKind: "text" },
            ],
          },
          {
            key: "kronos-search",
            label: "Verify final work dates",
            system: "New Kronos",
            outcome: "Last worked date and timekeeper",
            replacementInputs: [
              { key: "lastDayWorked", label: "Last day worked", placeholder: "MM/DD/YYYY", inputKind: "date" },
              { key: "timekeeperName", label: "Timekeeper name", placeholder: "Last, First", inputKind: "text" },
            ],
          },
          {
            key: "ucpath-transaction",
            label: "Create the termination",
            system: "UCPath",
            outcome: "Smart HR transaction number",
            replacementInputs: [
              { key: "transactionNumber", label: "Existing transaction number", placeholder: "Transaction #", inputKind: "id" },
            ],
          },
          {
            key: "kuali-finalization",
            label: "Finalize the separation",
            system: "Kuali",
            outcome: "Completed document and receipt",
          },
        ],
      },
    },
    absences: {
      roster: NO_ROSTER_TYPED,
      duplicateCheck: NO_DUP_CHECK,
      multiFile: NO_UPLOAD_MULTI,
      merge: NO_UPLOAD_MERGE,
      memberOutcomes: {
        state: "not-built",
        reason: "Several typed doc IDs do fan out into members, but no outcome vocabulary has been written for them — their detail column is still the free-text fact the run sends.",
      },
    },
  },
  onboarding: {
    id: "onboarding",
    code: "on",
    label: "Onboarding",
    category: "Onboarding",
    version: 11,
    minorVersion: 1,
    systems: ["crm", "ucpath", "i9", "kuali"],
    start: {
      note: "Walks one new hire from their CRM record through the UCPath hire, the I-9 and the Kuali onboarding document.",
      methods: [
        {
          kind: "typed",
          label: "Campus emails",
          accepts: ["email"],
          separator: "comma",
          placeholder: "mdelgado@example.invalid, riglesias@example.invalid",
          parserLabel: "Campus email addresses, comma-separated — the CRM record is found by email",
          note: "The hire's name comes from CRM, so the row is titled with the address until CRM resolves it.",
          examples: [
            { key: "two", label: "Two hires", values: ["mdelgado@example.invalid", "riglesias@example.invalid"], note: "titles stay as typed until CRM resolves them" },
            { key: "bad", label: "With a bad address", values: ["mdelgado@example.invalid", "riglesias@example"], note: "a malformed address is refused per line" },
          ],
        },
      ],
      choices: [workerChoice()],
      flags: [dryRunFlag()],
    },
    absences: {
      roster: {
        state: "not-applicable",
        reason: "The start is a campus email and the hire's identity comes from their CRM record, so there is no name a roster could turn into an employee ID.",
      },
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-built",
        reason: "A hire filed twice is a real hazard here and the check is not wired. What stands in for it today is the UCPath person search, which is a step of the run rather than a refusal at the start.",
      },
      multiFile: NO_UPLOAD_MULTI,
      merge: NO_UPLOAD_MERGE,
      memberOutcomes: NO_MEMBERS,
      delegation: NO_DELEGATION,
    },
  },
  "person-lookup": {
    id: "person-lookup",
    code: "pl",
    label: "Person Lookup",
    category: "Search",
    version: 5,
    systems: ["ucpath", "crm"],
    memberOutcomes: PERSON_LOOKUP_MEMBER_OUTCOMES,
    start: {
      note: "Looks one person up in UCPath and CRM and reports what it found. It writes nothing, anywhere.",
      methods: [
        {
          kind: "typed",
          label: "People",
          accepts: ["eid", "name"],
          separator: "semicolon",
          placeholder: "10084412; Battistessa, Johnnie",
          parserLabel: "EIDs or names, SEMICOLON-separated — a name holds a comma, so a comma cannot separate the list",
          note: "Each value is read on its own: all digits is an EID, anything else is a name.",
          visibleWhen: { choice: "mode", equals: ["search"] },
          examples: [
            { key: "mixed", label: "An EID and a name", values: ["10084412", "Battistessa, Johnnie"], note: "the same box takes both — nothing had to be typed twice" },
            { key: "two", label: "Two lookups", values: ["10084412", "10091755"], note: "a two-member group" },
          ],
        },
        {
          kind: "typed",
          label: "People",
          accepts: ["personMatch"],
          separator: "semicolon",
          placeholder: "Reyes, Marta, 01/02/1980, x; Patel, Rina, x, 123456789",
          parserLabel: "Name, DOB, SSN records, SEMICOLON-separated — the final two comma fields are DOB then SSN; x means unavailable",
          note: "Every person needs a legal name and at least one hard identifier. A line with x for both DOB and SSN is refused.",
          visibleWhen: { choice: "mode", equals: ["match"] },
          examples: [
            { key: "two", label: "Two people", values: ["Reyes, Marta, 01/02/1980, x", "Patel, Rina, x, 123456789"], note: "one matches by DOB and one by SSN" },
            { key: "no-ssn", label: "No SSN", values: ["Reyes, Marta, 01/02/1980, x"], note: "x explicitly marks the unavailable SSN" },
            { key: "refused", label: "Refused line", values: ["Reyes, Marta, x, x"], note: "both hard identifiers are absent, so the server refuses it" },
          ],
        },
      ],
      choices: [
        {
          key: "mode",
          label: "Lookup mode",
          note: "Which UCPath question this run asks.",
          options: PERSON_LOOKUP_MODE_OPTIONS,
          defaultValue: "search",
        },
        workerChoice(),
      ],
      flags: [crmCheckFlag()],
    },
    absences: {
      dryRun: {
        state: "not-applicable",
        reason: "It writes nothing, anywhere — every run of it is already a rehearsal, so a dry-run switch would be a control with no off state.",
      },
      roster: NO_ROSTER_TYPED,
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-applicable",
        reason: "Nothing is filed, so there is no second filing to refuse.",
      },
      multiFile: NO_UPLOAD_MULTI,
      merge: NO_UPLOAD_MERGE,
      delegation: NO_DELEGATION,
      systemWrite: {
        state: "not-applicable",
        reason: "Read-only by design. It is the workflow other workflows delegate to precisely because it cannot change anything.",
      },
    },
  },
  "i9-lookup": {
    id: "i9-lookup",
    code: "i9",
    label: "I-9 Lookup",
    category: "Search",
    version: 3,
    systems: ["i9"],
    notStartable: "Delegated only — an I-9 lookup is enrichment inside its parent's run, and on its own it would answer a question nobody asked.",
    absences: {
      memberOutcomes: NO_MEMBERS,
      delegation: NO_DELEGATION,
      systemWrite: {
        state: "not-applicable",
        reason: "Read-only. It reads the I-9 portal; creating a profile belongs to Onboarding, which is the workflow that knows a hire is real.",
      },
    },
  },
  "work-study": {
    id: "work-study",
    code: "ws",
    label: "Work-Study",
    category: "Work Study",
    version: 5,
    systems: ["ucpath"],
    start: {
      note: "Files one work-study transaction in UCPath for a person, effective on the date the run carries.",
      methods: [
        {
          kind: "typed",
          label: "EIDs",
          accepts: ["eid"],
          separator: "comma",
          placeholder: "10601188, 10084412",
          parserLabel: "UCPath EIDs, comma-separated — 8 digits each",
          note: "One run per person.",
          examples: [
            { key: "one", label: "A single person", values: ["10084412"], note: "one value mints a Run Row, not a group" },
            { key: "active", label: "One already running", values: ["10601188"], note: "10601188 is queued in this panel right now — the server rejects a second one" },
          ],
        },
        {
          kind: "spreadsheet",
          label: "Import a spreadsheet",
          note: "The award export becomes N runs — but only after a header row, a column mapping and a per-cell accept-or-reject on every row.",
        },
      ],
      choices: [workerChoice(undefined, ["typed"])],
      flags: [dryRunFlag(["typed"])],
    },
    absences: {
      roster: NO_ROSTER_TYPED,
      presets: NO_PRESET,
      duplicateCheck: NO_DUP_CHECK,
      multiFile: NO_UPLOAD_MULTI,
      merge: NO_UPLOAD_MERGE,
      memberOutcomes: {
        state: "not-built",
        reason: "A spreadsheet import fans out into members and no outcome vocabulary has been written for them yet.",
      },
      delegation: NO_DELEGATION,
    },
  },
  "kronos-pay-rule": {
    id: "kronos-pay-rule",
    code: "kp",
    label: "Kronos Pay Rule",
    category: "Payroll",
    version: 3,
    systems: ["kronos"],
    start: {
      note: "Reads a person's union and current pay rule, decides the correct one, and updates it in Kronos.",
      methods: [
        {
          kind: "typed",
          label: "EIDs",
          accepts: ["eid"],
          separator: "comma",
          placeholder: "10312007, 10084412",
          parserLabel: "UCPath EIDs, comma-separated — 8 digits each",
          note: "One run per person.",
          examples: [{ key: "three", label: "Three pay rules", values: ["10312007", "10084412", "10091755"], note: "a three-member group" }],
        },
      ],
      choices: [workerChoice()],
      flags: [],
    },
    absences: {
      dryRun: {
        state: "not-built",
        reason: "It changes a pay rule in Kronos and honours no rehearsal. A dry run belongs here and is not wired — this is the one write in the product you cannot practise.",
      },
      roster: NO_ROSTER_TYPED,
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-applicable",
        reason: "Setting the same pay rule twice is the same pay rule — there is no duplicate to refuse.",
      },
      multiFile: NO_UPLOAD_MULTI,
      merge: NO_UPLOAD_MERGE,
      memberOutcomes: {
        state: "not-built",
        reason: "Several typed EIDs fan out into members and no outcome vocabulary has been written for them yet.",
      },
      delegation: NO_DELEGATION,
    },
  },
  ocr: {
    id: "ocr",
    code: "oc",
    label: "OCR",
    category: "Utils",
    version: 9,
    minorVersion: 1,
    systems: ["i9"],
    start: {
      note: "Reads a document and stops at a review. Started here it is STANDALONE: nothing delegated it, so approving would release no work and there is no approve step.",
      methods: [
        {
          kind: "upload",
          label: "Upload a PDF",
          accepts: ["pdf"],
          multiFile: true,
          merge: false,
          documentNoun: "document",
          coordinator: "review-only",
          note: "Each file becomes its own review — a standalone review has no target workflow and no fan-out.",
        },
      ],
      choices: [
        {
          key: "formType",
          label: "Form type",
          note: "Which spec reads the pages. A standalone run still declares one, because the spec is what decides which fields exist.",
          defaultValue: "verify",
          options: OCR_FORM_TYPE_OPTIONS,
        },
        ...rosterChoices(),
        workerChoice(),
      ],
      flags: [],
    },
    absences: {
      dryRun: {
        state: "not-applicable",
        reason: "A standalone review reads a document and stops. There is no approve step and no fan-out, so there is no write for a rehearsal to suppress.",
      },
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-applicable",
        reason: "Reading the same document twice files nothing twice — there is no duplicate to refuse.",
      },
      merge: {
        state: "not-applicable",
        reason: "Each file becomes its own review. Merging is an OnBase concern: it imports one file, so its pages have to arrive as one document.",
      },
      memberOutcomes: {
        state: "not-applicable",
        reason: "Approval IS delegation, so a standalone review has no fan-out and no members. The people it read are records in the review, not rows.",
      },
      systemWrite: {
        state: "not-applicable",
        reason: "It reads a document and parks at a review. Every write in an OCR-backed flow belongs to the target workflow the review releases.",
      },
    },
  },
  "oath-signature": {
    id: "oath-signature",
    code: "os",
    label: "Oath Signature",
    category: "Onboarding",
    version: 6,
    systems: ["ucpath"],
    start: {
      note: "Signs each person's oath in UCPath. No ServiceNow ticket — signing only.",
      methods: [
        {
          kind: "typed",
          label: "EIDs",
          accepts: ["eid"],
          separator: "comma",
          placeholder: "10084412, 10091755",
          parserLabel: "UCPath EIDs, comma-separated — 8 digits each",
          note: "Signs the oath for a person you already have an EID for. No document is read.",
          examples: [{ key: "two", label: "Two signers", values: ["10084412", "10091755"], note: "a two-member group" }],
        },
        {
          kind: "upload",
          label: "Upload a packet",
          accepts: ["pdf"],
          multiFile: true,
          merge: false,
          documentNoun: "oath packet",
          coordinator: "packet-group",
          note: "Reads every signer off the packet, then signs each oath in UCPath after you approve the review.",
        },
      ],
      choices: [
        { ...lockedFormType("oath", "The target is Oath Signature, so the spec that reads the pages is fixed to Oath."), methods: ["upload"] },
        ...rosterChoices({ methods: ["upload"] }),
        workerChoice(),
      ],
      flags: [dryRunFlag(["upload"])],
    },
    absences: {
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-applicable",
        reason: "Signing an oath twice is the same signed oath. The duplicate check guards a ServiceNow FILING, which is Oath Upload's job and not this one's.",
      },
      merge: {
        state: "not-applicable",
        reason: "Each packet is its own set of signers. Two packets merged into one would put two departments' people under a single coordinator row.",
      },
      memberOutcomes: {
        state: "not-built",
        reason: "Its signers are member rows and no outcome vocabulary has been written for them — a signer's detail column is still the free-text fact the run sends.",
      },
    },
  },
  "oath-upload": {
    id: "oath-upload",
    code: "ou",
    label: "Oath Upload",
    category: "Onboarding",
    version: 6,
    systems: ["ucpath", "servicenow"],
    start: {
      note: "One row for the signed document: OCR prep → your approval → wait for the signers → file the ServiceNow ticket.",
      methods: [
        {
          kind: "upload",
          label: "Upload the signed document",
          accepts: ["pdf"],
          multiFile: true,
          merge: false,
          documentNoun: "signed oath document",
          coordinator: "single-run",
          linkedPanel: "oath-signature",
          linkedNoun: "signers",
          note: "ONE Run Row walks the whole document. Its signers are linked runs in the Oath Signature panel, never members of this row.",
        },
      ],
      choices: [
        {
          key: "mode",
          label: "What to do with it",
          note: "The two modes do genuinely different things, which is why one of them hides the roster and the workers.",
          defaultValue: "full",
          options: [
            { value: "full", label: "Full run", note: "read the document, wait for your approval, sign every signer, then file the ticket" },
            { value: "upload-only", label: "Upload only", note: "file one ServiceNow ticket with the PDF attached. Nothing is read, nothing is signed — so there is nothing to roster against and nothing to parallelize" },
          ],
        },
        lockedFormType("oath", "Oath Upload files an oath, so the spec that reads the pages is fixed to Oath."),
        ...rosterChoices({ visibleWhen: { choice: "mode", equals: ["full"] } }),
        workerChoice({ choice: "mode", equals: ["full"] }),
      ],
      flags: [dryRunFlag(), DUPLICATE_CHECK_FLAG],
    },
    absences: {
      presets: {
        state: "not-applicable",
        reason: "Its `What to do with it` choice is a MODE, not a preset: `Upload only` does a different job (one ticket, nothing read, nothing signed) rather than the same job with steps left out.",
      },
      merge: {
        state: "not-applicable",
        reason: "One row walks one signed document. Two documents merged would file one ticket for two things.",
      },
      memberOutcomes: {
        state: "not-applicable",
        reason: "It has no members by design — its signers are LINKED runs in the Oath Signature panel, each with its own row, receipt and retry.",
      },
    },
  },
  "emergency-contact": {
    id: "emergency-contact",
    code: "ec",
    label: "Emergency Contact",
    category: "Onboarding",
    version: 4,
    systems: ["ucpath"],
    start: {
      note: "Reads each employee's emergency contact off the form, then fills it in UCPath.",
      methods: [
        {
          kind: "upload",
          label: "Upload forms",
          accepts: ["pdf"],
          multiFile: true,
          merge: false,
          documentNoun: "contact form packet",
          coordinator: "packet-group",
          note: "Each file becomes its own packet — several files are several independent runs, never one merged document.",
        },
      ],
      choices: [
        lockedFormType("emergency-contact", "The target is Emergency Contact, so the spec that reads the pages is fixed to it."),
        ...rosterChoices(),
        workerChoice(),
      ],
      flags: [dryRunFlag()],
    },
    absences: {
      presets: NO_PRESET,
      duplicateCheck: NO_DUP_CHECK,
      merge: {
        state: "not-applicable",
        reason: "Each file is its own packet of people. Merging two would put two packets' contacts under one coordinator row.",
      },
      memberOutcomes: {
        state: "not-built",
        reason: "Each person is a member row and no outcome vocabulary has been written for them yet.",
      },
      delegation: {
        state: "not-applicable",
        reason: "The OCR review it runs is DELEGATED TO it, not by it — the review is a child of this packet, so the arrow points the other way.",
      },
    },
  },
  onbase: {
    id: "onbase",
    code: "ob",
    label: "OnBase",
    category: "OnBase",
    version: 5,
    systems: ["onbase", "ucpath"],
    start: {
      note: "Reads each person off the pages, then files the document under their record in OnBase.",
      methods: [
        {
          kind: "upload",
          label: "Upload pages",
          accepts: ["pdf"],
          multiFile: true,
          merge: true,
          documentNoun: "document",
          coordinator: "packet-group",
          note: "Several files MERGE into one document — OnBase imports a single file, so three PDFs become one three-page import rather than three runs.",
        },
      ],
      choices: [
        {
          key: "onbaseDocType",
          label: "Document type",
          note: "The exact type from OnBase's Import Document screen. It decides the keyword set the import fills.",
          defaultValue: "X_HR_Emergency Contact",
          options: ONBASE_DOC_TYPE_OPTIONS,
        },
        ...rosterChoices(),
        workerChoice(),
      ],
      flags: [dryRunFlag()],
    },
    absences: {
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-built",
        reason: "Filing the same page under the same person twice is a real hazard in OnBase and the check is not wired here — it exists only on Oath Upload's ServiceNow filing.",
      },
      memberOutcomes: {
        state: "not-built",
        reason: "Each person is a member row and no outcome vocabulary has been written for them yet.",
      },
      delegation: {
        state: "not-applicable",
        reason: "The OCR review it runs is DELEGATED TO it, not by it — the review is a child of this document, so the arrow points the other way.",
      },
    },
  },
  "i9-check": {
    id: "i9-check",
    code: "ic",
    label: "I-9 Check",
    category: "Separations",
    version: 2,
    systems: ["ucpath", "i9"],
    memberOutcomes: I9_MEMBER_OUTCOMES,
    start: {
      note: "Reads each person off the scan, searches UCPath for them, and appends the retention tracker. The review completes itself — there is nothing to approve.",
      methods: [
        {
          kind: "upload",
          label: "Upload the scan",
          accepts: ["pdf"],
          multiFile: true,
          merge: false,
          documentNoun: "I-9 roster scan",
          coordinator: "packet-group",
          note: "One member per person on the scan, created when the review completes rather than when you approve it.",
        },
      ],
      choices: [
        lockedFormType("i9", "The target is I-9 Check, so the spec that reads the pages is fixed to I-9."),
        workerChoice(),
      ],
      flags: [],
    },
    absences: {
      dryRun: {
        state: "not-applicable",
        reason: "It reads UCPath and appends the retention tracker — a local file, not a system of record. There is no HR write for a rehearsal to suppress.",
      },
      roster: {
        state: "not-applicable",
        reason: "The scan IS the roster. Each person on it is searched in UCPath by name, which is the work rather than a shortcut around it.",
      },
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-applicable",
        reason: "Checking the same person twice appends the tracker twice and changes nothing about them — there is no filing to refuse.",
      },
      merge: {
        state: "not-applicable",
        reason: "Each scan is its own batch of people.",
      },
      delegation: {
        state: "not-applicable",
        reason: "The OCR review it runs is DELEGATED TO it, not by it — the review is a child of this scan, so the arrow points the other way.",
      },
      systemWrite: {
        state: "not-applicable",
        reason: "It reads UCPath and appends a local retention tracker. Nothing in UCPath, Kuali, Kronos, OnBase or the I-9 portal changes.",
      },
    },
  },
  "crm-doc-download": {
    id: "crm-doc-download",
    code: "cd",
    label: "CRM Doc Download",
    category: "Utils",
    version: 3,
    systems: ["crm"],
    start: {
      note: "Finds a person's onboarding record in CRM and downloads the documents attached to it.",
      methods: [
        {
          kind: "typed",
          label: "EIDs or emails",
          accepts: ["eid", "email"],
          separator: "comma",
          placeholder: "10084412, sortiz@example.invalid",
          parserLabel: "EIDs or campus emails, comma-separated — each value is read on its own",
          note: "The same box takes both: all digits is an EID, anything with an @ is an email.",
          examples: [
            { key: "mixed", label: "An EID and an email", values: ["10084412", "sortiz@example.invalid"], note: "per-token discrimination — nothing had to be typed twice" },
          ],
        },
      ],
      choices: [workerChoice()],
      flags: [],
    },
    absences: {
      dryRun: {
        state: "not-applicable",
        reason: "Its whole product is a file on disk. A downloaded document is an output, not a write — nothing about it needs undoing, so there is nothing to rehearse.",
      },
      roster: NO_ROSTER_TYPED,
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-applicable",
        reason: "Downloading the same document twice overwrites a file. Nothing is filed, so there is no duplicate to refuse.",
      },
      multiFile: NO_UPLOAD_MULTI,
      merge: NO_UPLOAD_MERGE,
      memberOutcomes: {
        state: "not-built",
        reason: "Several typed values fan out into members and no outcome vocabulary has been written for them yet.",
      },
      delegation: NO_DELEGATION,
      systemWrite: {
        state: "not-applicable",
        reason: "It downloads files. No HR record anywhere changes.",
      },
    },
  },
  "sharepoint-download": {
    id: "sharepoint-download",
    code: "sp",
    label: "SharePoint Download",
    category: "Utils",
    version: 2,
    systems: ["crm"],
    start: {
      note: "Downloads the current roster export from SharePoint into the roster folder. Every roster-backed start reads whatever this leaves behind.",
      methods: [
        {
          kind: "bare",
          label: "Run it",
          note: "There is nothing to type and nothing to pick — the run IS the instruction. It takes one row and leaves one file.",
        },
      ],
      choices: [],
      flags: [],
    },
    absences: {
      dryRun: {
        state: "not-applicable",
        reason: "Its whole product is a file on disk. A download is an output, not a write, so there is nothing for a rehearsal to stop short of.",
      },
      roster: {
        state: "not-applicable",
        reason: "It IS the roster download. Every roster-backed start reads whatever this leaves behind.",
      },
      workers: {
        state: "not-applicable",
        reason: "One run, one file. There is nothing to split across a second browser.",
      },
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-applicable",
        reason: "A second download overwrites a file and files nothing.",
      },
      multiFile: NO_UPLOAD_MULTI,
      merge: NO_UPLOAD_MERGE,
      subSelections: {
        state: "not-applicable",
        reason: "There is nothing to decide: no roster to pick, no form spec, no document type and nothing to parallelize. The run IS the instruction.",
      },
      memberOutcomes: NO_MEMBERS,
      delegation: NO_DELEGATION,
      systemWrite: {
        state: "not-applicable",
        reason: "It leaves one file in the roster folder. No HR record anywhere changes.",
      },
    },
  },
  "old-kronos-reports": {
    id: "old-kronos-reports",
    code: "kr",
    label: "Old Kronos Reports",
    category: "Timekeeping",
    version: 4,
    systems: ["kronos"],
    start: {
      note: "Builds and downloads a timekeeping report into the reports folder. It writes no HR record — the output is a file.",
      methods: [
        {
          kind: "bare",
          label: "Run the report",
          note: "There is nothing to type. The span below is the whole instruction, and it takes one row.",
        },
      ],
      choices: [
        {
          key: "reportSpan",
          label: "Report span",
          note: "How much of the timekeeping history the report builder has to assemble.",
          defaultValue: "pay-period",
          options: [
            { value: "week", label: "One week" },
            { value: "pay-period", label: "Pay period" },
            { value: "quarter", label: "Quarter to date", note: "the builder is slow on this one — the patience below tracks it" },
          ],
        },
        {
          key: "reportPatience",
          label: "How long to wait for the builder",
          note: "A quarter-span report is not a slow one-week report; the wait belongs to the run, not to the machine.",
          defaultValue: "auto",
          options: [
            { value: "auto", label: "Match the span", note: "the server derives it — 4m for a week, 7m for a pay period, 15m for a quarter" },
            { value: "240", label: "4 minutes" },
            { value: "420", label: "7 minutes" },
            { value: "900", label: "15 minutes" },
          ],
        },
      ],
      flags: [],
    },
    absences: {
      dryRun: {
        state: "not-applicable",
        reason: "Its whole product is a file on disk. A report is an output, not a write — nothing about it needs undoing.",
      },
      roster: {
        state: "not-applicable",
        reason: "The report is built from Kronos' own timekeeping data; there are no names to resolve.",
      },
      workers: {
        state: "not-applicable",
        reason: "One run builds one report. Kronos assembles it server-side, so a second browser would sit and wait beside the first.",
      },
      presets: NO_PRESET,
      duplicateCheck: {
        state: "not-applicable",
        reason: "Building the same report twice leaves two files and files nothing.",
      },
      multiFile: NO_UPLOAD_MULTI,
      merge: NO_UPLOAD_MERGE,
      memberOutcomes: NO_MEMBERS,
      delegation: NO_DELEGATION,
      systemWrite: {
        state: "not-applicable",
        reason: "It leaves report files in the reports folder. No HR record anywhere changes.",
      },
    },
  },
};

export const DEMO_WORKFLOW_LIST: DemoWorkflowRef[] = Object.values(DEMO_WORKFLOWS);

export interface DescriptorVersion {
  major: number;
  minor: number;
}

export function descriptorVersion(workflow: DemoWorkflowRef): DescriptorVersion {
  return { major: workflow.version, minor: workflow.minorVersion ?? 0 };
}

export function fmtVersion(version: DescriptorVersion): string {
  return `${version.major}.${version.minor}`;
}

export function fmtVersionTag(version: DescriptorVersion): string {
  return `v${fmtVersion(version)}`;
}

export function workflowVersionTag(workflow: DemoWorkflowRef): string {
  return fmtVersionTag(descriptorVersion(workflow));
}

export function archiveKey(version: DescriptorVersion): number {
  return version.major;
}

export function startContractToken(workflow: DemoWorkflowRef, major = workflow.version): string {
  return `${workflow.code}-c${major}`;
}

export interface WorkflowCategoryGroup {
  label: string;
  workflows: DemoWorkflowRef[];
}

export function buildWorkflowCategoryGroups(
  workflows: readonly DemoWorkflowRef[] = DEMO_WORKFLOW_LIST,
  order: readonly string[] = DEMO_CATEGORY_ORDER,
): WorkflowCategoryGroup[] {
  const byCategory = new Map<string, DemoWorkflowRef[]>();
  const seenOrder: string[] = [];
  for (const w of workflows) {
    const category = w.category || DEMO_CATEGORY_OTHER;
    let bin = byCategory.get(category);
    if (!bin) {
      bin = [];
      byCategory.set(category, bin);
      seenOrder.push(category);
    }
    bin.push(w);
  }

  const ordered: string[] = [];
  for (const category of order) if (byCategory.has(category)) ordered.push(category);
  for (const category of seenOrder) {
    if (category === DEMO_CATEGORY_OTHER) continue;
    if (order.includes(category)) continue;
    ordered.push(category);
  }
  if (byCategory.has(DEMO_CATEGORY_OTHER)) ordered.push(DEMO_CATEGORY_OTHER);

  return ordered.map((label) => ({ label, workflows: byCategory.get(label) ?? [] }));
}

export function startableWorkflows(workflows: readonly DemoWorkflowRef[] = DEMO_WORKFLOW_LIST): DemoWorkflowRef[] {
  return workflows.filter((w) => w.start !== undefined);
}

export function unstartableWorkflows(
  workflows: readonly DemoWorkflowRef[] = DEMO_WORKFLOW_LIST,
): { workflow: DemoWorkflowRef; reason: string }[] {
  return workflows
    .filter((w) => w.start === undefined)
    .map((w) => ({
      workflow: w,
      reason: w.notStartable ?? "No start path is declared, and no reason was served for that.",
    }));
}

export function startWorkflowGroups(workflows: readonly DemoWorkflowRef[] = DEMO_WORKFLOW_LIST): WorkflowCategoryGroup[] {
  return buildWorkflowCategoryGroups(startableWorkflows(workflows));
}

export function requireStartCapability(workflow: DemoWorkflowRef): StartCapabilityWire {
  if (!workflow.start) {
    throw new Error(`demo wire: ${workflow.label} (${workflow.id}) declares no start capability — it is not startable`);
  }
  return workflow.start;
}

export function requireStartMethod(
  capability: StartCapabilityWire,
  kind: StartMethodKind,
  values: Record<string, string> = {},
): StartMethodWire {
  const candidates = capability.methods.filter((method) => method.kind === kind);
  if (candidates.length === 0) {
    throw new Error(`demo wire: this start declares no "${kind}" method — it offers [${capability.methods.map((m) => m.kind).join(", ")}]`);
  }
  const matching = candidates.filter((method) => {
    if (method.kind !== "typed" || !method.visibleWhen) return true;
    const gate = capability.choices.find((choice) => choice.key === method.visibleWhen?.choice);
    if (!gate) {
      throw new Error(`demo wire: ${kind} method is gated on "${method.visibleWhen.choice}", which this start does not declare`);
    }
    const value = values[gate.key] ?? gate.defaultValue;
    return method.visibleWhen.equals.includes(value);
  });
  if (matching.length !== 1 || !matching[0]) {
    throw new Error(`demo wire: ${kind} resolves to ${matching.length} methods for choices ${JSON.stringify(values)} — expected exactly one`);
  }
  return matching[0];
}

export function launcherStartMethods(capability: StartCapabilityWire): [StartMethodWire, ...StartMethodWire[]] {
  const [first, ...rest] = capability.methods;
  if (!first) {
    throw new Error("demo wire: this start declares no launcher method");
  }
  return [first, ...rest];
}

export function defaultChoiceValues(capability: StartCapabilityWire): Record<string, string> {
  const out: Record<string, string> = {};
  for (const choice of capability.choices) out[choice.key] = choice.defaultValue;
  return out;
}

export function visibleChoices(
  capability: StartCapabilityWire,
  method: StartMethodKind,
  values: Record<string, string>,
): StartChoiceWire[] {
  const shown: StartChoiceWire[] = [];
  for (const choice of capability.choices) {
    if (choice.methods && !choice.methods.includes(method)) continue;
    if (choice.visibleWhen) {
      const gate = capability.choices.find((c) => c.key === choice.visibleWhen?.choice);
      if (!gate) throw new Error(`demo wire: choice "${choice.key}" is gated on "${choice.visibleWhen.choice}", which this start does not declare`);
      const gateShown = shown.some((c) => c.key === gate.key);
      const gateValue = values[gate.key] ?? gate.defaultValue;
      if (!gateShown || !choice.visibleWhen.equals.includes(gateValue)) continue;
    }
    shown.push(choice);
  }
  return shown;
}

export function effectiveChoiceValues(
  capability: StartCapabilityWire,
  method: StartMethodKind,
  values: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const choice of visibleChoices(capability, method, values)) {
    out[choice.key] = values[choice.key] ?? choice.defaultValue;
  }
  return out;
}

export function visibleFlags(capability: StartCapabilityWire, method: StartMethodKind): StartFlagWire[] {
  return capability.flags.filter((f) => !f.methods || f.methods.includes(method));
}

export function defaultFlagValues(
  capability: StartCapabilityWire,
  choiceValues: Record<string, string>,
): Record<StartFlagWire["key"], boolean> {
  const out = { dryRun: false, duplicateCheck: false, crmCheck: false };
  for (const flag of capability.flags) {
    if (!flag.defaultWhen) continue;
    const gate = capability.choices.find((choice) => choice.key === flag.defaultWhen?.choice);
    if (!gate) {
      throw new Error(`demo wire: flag "${flag.key}" defaults from undeclared choice "${flag.defaultWhen.choice}"`);
    }
    const value = choiceValues[gate.key] ?? gate.defaultValue;
    out[flag.key] = flag.defaultWhen.equals.includes(value);
  }
  return out;
}

export function choiceOptionLabel(choice: StartChoiceWire, value: string): string {
  const found = choice.options.find((o) => o.value === value);
  if (!found) throw new Error(`demo wire: "${value}" is not an option of choice "${choice.key}"`);
  return found.label;
}

export function resolveMemberOutcome(workflow: DemoWorkflowRef, key: string): MemberOutcomeSpec {
  const found = workflow.memberOutcomes?.find((o) => o.key === key);
  if (!found) {
    throw new Error(
      `demo wire: ${workflow.label} (${workflow.id}) declares no member outcome "${key}" — ` +
        `its vocabulary is [${(workflow.memberOutcomes ?? []).map((o) => o.key).join(", ") || "none"}]`,
    );
  }
  return found;
}

export type DemoTab = "logs" | "review" | "receipt" | "people";

export type PanelKind = "run" | "review" | "group" | "member";

export function panelKindOf(row: Pick<DemoRow, "rowType" | "records">): PanelKind {
  if (row.rowType === "member") return "member";
  if (row.rowType === "group") return "group";
  return row.records ? "review" : "run";
}

export function tabsFor(row: Pick<DemoRow, "rowType" | "records">): DemoTab[] {
  return tabsForPanelKind(panelKindOf(row));
}

export function tabsForPanelKind(kind: PanelKind): DemoTab[] {
  if (kind === "review") return ["review", "logs", "receipt"];
  if (kind === "group") return ["people", "logs", "receipt"];
  return ["logs", "receipt"];
}

export const TAB_LABEL: Record<DemoTab, string> = {
  people: "People",
  review: "Review",
  logs: "Logs",
  receipt: "Receipt",
};

export type DemoCommandKey =
  | "retry"
  | "cancel"
  | "cancel-tree"
  | "bump"
  | "hide"
  | "rename"
  | "resolve-gate"
  | "resolve-write-present"
  | "resolve-write-absent"
  | "edit-checkpoint"
  | "continue-with-data"
  | "rerun-with-existing-data"
  | "rerun-with-different-input";

export type ActionPlacement = "footer" | "banner" | "outcome" | "menu" | "data" | "review";

export type ActionIntent = "primary" | "neutral" | "destructive" | "violet" | "success" | "info" | "warning";

export type ActionIconKey = "retry" | "cancel" | "bump" | "delete" | "review" | "resolve" | "rename" | "external" | "drill";

export interface ActionConfirmWire {
  title: string;
  body: string;
  confirmLabel: string;
  tone: "destructive" | "neutral";
}

export interface ActionDescriptorWire {
  key: string;
  kind: "command" | "navigation";
  command?: DemoCommandKey;
  label: string;
  detail?: string;
  intent: ActionIntent;
  icon?: ActionIconKey;
  placement: ActionPlacement[];
  expectedVersion?: number;
  confirm?: ActionConfirmWire;
  resolution?: string;
  payload?: Record<string, string>;
  navigate?: { kind: "self" | "panel" | "drill"; workflow?: string; runId?: string };
}

export interface GateCandidateSpec {
  heading: string;
  name: string;
  sub: string;
  eid?: string;
  matchedOn?: string;
  captureId?: string;
}

export interface GateOptionSpec {
  key: string;
  label: string;
  detail?: string;
  intent: ActionIntent;
  command: DemoCommandKey;
  placement?: ActionPlacement[];
  resolution?: string;
  confirm?: ActionConfirmWire;
  icon?: ActionIconKey;
}

export function actionsAt(actions: ActionDescriptorWire[], placement: ActionPlacement): ActionDescriptorWire[] {
  return actions.filter((a) => a.placement.includes(placement));
}

export type RecordFieldSource = "paper" | "roster" | "ucpath" | "operator";

export interface RecordCorrectionWire {
  recordId: string;
  field: string;
  from: string;
  to: string;
  priorSource: RecordFieldSource;
  priorConfidence?: number;
  correctedBy: string;
  correctedAt: string;
}

export interface RecordFieldReading {
  label: string;
  value: string;
  source: RecordFieldSource;
  confidence?: number;
}

export function buildRecordCorrections(
  recordId: string,
  fields: RecordFieldReading[],
  edits: Record<string, string>,
  correctedAt: string,
  correctedBy: string = DEMO_OPERATOR,
): RecordCorrectionWire[] {
  const out: RecordCorrectionWire[] = [];
  for (const f of fields) {
    const typed = edits[`${recordId}:${f.label}`];
    if (typed === undefined || typed === f.value) continue;
    out.push({
      recordId,
      field: f.label,
      from: f.value,
      to: typed,
      priorSource: f.source,
      priorConfidence: f.confidence,
      correctedBy,
      correctedAt,
    });
  }
  return out;
}

export interface ActionPolicyContext {
  status: ProposedStatus;
  projectedVersion: number;
  memberCount: number;
  rejectedCount: number;
  title: string;
  workflow: DemoWorkflowRef;
  stagedWrites: number;
}

const HIDE_CONFIRM = (what: string): ActionConfirmWire => ({
  title: "Remove this row from the queue?",
  body: `${what} The run's receipt, evidence and ledger entries stay in history — only the row stops being listed. Nothing is un-done in any system.`,
  confirmLabel: "Remove row",
  tone: "destructive",
});

export function deriveActions(spec: DemoRowSpec, ctx: ActionPolicyContext): ActionDescriptorWire[] {
  const out: ActionDescriptorWire[] = [];
  const v = ctx.projectedVersion;
  const isGroup = spec.rowType === "group";

  for (const opt of spec.gate?.options ?? []) {
    out.push({
      key: opt.key,
      kind: "command",
      command: opt.command,
      label: opt.label,
      detail: opt.detail,
      intent: opt.intent,
      icon: opt.icon,
      placement: opt.placement ?? ["banner"],
      expectedVersion: v,
      resolution: opt.resolution,
      confirm: opt.confirm,
    });
  }

  if (spec.containment === "rejected") {
    out.push({
      key: "hide",
      kind: "command",
      command: "hide",
      label: "Delete",
      intent: "destructive",
      icon: "delete",
      placement: ["footer", "menu"],
      expectedVersion: v,
      confirm: HIDE_CONFIRM(`“${ctx.title}” never became a run — no task exists for it.`),
    });
    return out;
  }

  const cancelTree: ActionDescriptorWire = {
    key: "cancel-tree",
    kind: "command",
    command: "cancel-tree",
    label: "Cancel group and everything under it",
    intent: "neutral",
    icon: "cancel",
    placement: ["footer", "menu"],
    expectedVersion: v,
  };
  const cancelRun: ActionDescriptorWire = {
    key: "cancel",
    kind: "command",
    command: "cancel",
    label: "Cancel",
    intent: "neutral",
    icon: "cancel",
    placement: ["footer", "menu"],
    expectedVersion: v,
    confirm: {
      title: `Cancel ${ctx.title}?`,
      body:
        ctx.stagedWrites > 0
          ? `The run stops where it is. ${ctx.stagedWrites} staged write${ctx.stagedWrites === 1 ? "" : "s"} in the Data tab ${ctx.stagedWrites === 1 ? "is" : "are"} discarded unsubmitted; nothing already written to ${ctx.workflow.systems.join(" / ")} is reversed.`
          : `The run stops where it is. Nothing already written to ${ctx.workflow.systems.join(" / ")} is reversed — cancelling is not an undo.`,
      confirmLabel: "Cancel run",
      tone: "destructive",
    },
  };
  const replaysDelegatedChild = spec.mirroredFrom !== undefined && spec.subjectKind !== "file";
  const retry: ActionDescriptorWire = {
    key: "retry",
    kind: "command",
    command: "retry",
    label: replaysDelegatedChild ? "Retry the lookup" : "Retry",
    intent: "primary",
    icon: "retry",
    placement: ["footer", "menu"],
    expectedVersion: v,
    confirm: replaysDelegatedChild
      ? {
          title: "Replay the delegated lookup?",
          body: `The CHILD run is replayed under its own task id, so this ${ctx.workflow.label} run resumes behind it instead of starting over. Nothing that already ran is repeated, and nothing has been written to ${ctx.workflow.systems.join(" / ")}.`,
          confirmLabel: "Retry the lookup",
          tone: "neutral",
        }
      : undefined,
  };
  const hide: ActionDescriptorWire = {
    key: "hide",
    kind: "command",
    command: "hide",
    label: "Delete",
    intent: "destructive",
    icon: "delete",
    placement: ["footer", "menu"],
    expectedVersion: v,
    confirm: HIDE_CONFIRM(
      isGroup
        ? `“${ctx.title}” and its ${ctx.memberCount} member row${ctx.memberCount === 1 ? "" : "s"} stop being listed.`
        : `“${ctx.title}” stops being listed.`,
    ),
  };

  switch (ctx.status) {
    case "queued":
      out.push({
        key: "bump",
        kind: "command",
        command: "bump",
        label: "Bump",
        intent: "primary",
        icon: "bump",
        placement: ["footer", "menu"],
        expectedVersion: v,
      });
      out.push(isGroup ? cancelTree : cancelRun);
      break;
    case "running":
    case "waiting":
      out.push(isGroup ? cancelTree : cancelRun);
      break;
    case "parked":
      out.push(
        isGroup
          ? cancelTree
          : {
              ...cancelRun,
              confirm: {
                title: `Cancel ${ctx.title}?`,
                body: `The run stops where it is. This does NOT settle the parked write — whether the submit landed in ${ctx.workflow.systems.join(" / ")} is still unknown, and cancelling neither confirms it nor reverses it. Record the outcome with one of the two resolutions when you know it.`,
                confirmLabel: "Cancel run",
                tone: "destructive",
              },
            },
      );
      break;
    case "failed": {
      const skipFooterRetry =
        (spec.mirroredFrom !== undefined && spec.subjectKind === "file") ||
        (spec.workflowId === "ocr" && spec.reviewOf !== undefined);
      if (!skipFooterRetry) out.push(retry);
      out.push(hide);
      break;
    }
    case "cancelled":
      out.push(retry, hide);
      break;
    case "verifiedDone":
    case "doneWarnings":
      out.push(retry, hide);
      break;
  }

  const reads = spec.data.filter((d) => d.dir === "read").length;
  const live = ctx.status === "running" || ctx.status === "queued";
  const resumable = ctx.status === "failed" || ctx.status === "cancelled";
  if (reads > 0 && !live && ctx.status !== "parked") {
    out.push(
      resumable
        ? {
            key: "continue-with-data",
            kind: "command",
            command: "continue-with-data",
            label: "Save & continue",
            detail:
              "Saves your corrections to this run's checkpoint and releases the SAME run to carry on from the step it stopped at. It keeps its run id, its attempt history and its receipt.",
            intent: "primary",
            icon: "resolve",
            placement: ["data"],
            expectedVersion: v,
          }
        : {
            key: "save-checkpoint",
            kind: "command",
            command: "edit-checkpoint",
            label: "Save corrections",
            detail:
              "Writes your corrected values back to this run's checkpoint. Carries the generation your view was captured at. It does not release any work — nothing on this run is waiting on a value.",
            intent: "neutral",
            icon: "resolve",
            placement: ["data"],
            expectedVersion: v,
          },
    );
    out.push({
      key: "rerun-existing",
      kind: "command",
      command: "rerun-with-existing-data",
      label: "Start custom run",
      detail:
        "Enqueues a FRESH custom run on the current workflow version using the complete data set shown here, including your corrections. This row keeps its own history; the two are separate runs with separate receipts.",
      intent: resumable ? "neutral" : "primary",
      icon: "retry",
      placement: ["data"],
      expectedVersion: v,
    });
  }

  const outcomeAction = deriveOutcomeAction(spec, ctx);
  if (outcomeAction) out.push(outcomeAction);

  if (spec.rowType !== "member") {
    out.push({
      key: "rename",
      kind: "command",
      command: "rename",
      label: spec.displayName ? "Rename run…" : "Name this run…",
      intent: "neutral",
      icon: "rename",
      placement: ["menu"],
      expectedVersion: v,
    });
  }

  return out;
}

function deriveOutcomeAction(spec: DemoRowSpec, ctx: ActionPolicyContext): ActionDescriptorWire | null {
  if (spec.mirroredFrom && spec.subjectKind === "file") return null;

  switch (ctx.status) {
    case "waiting":
      return { key: "open-gate", kind: "navigation", label: "Review", intent: "info", icon: "review", placement: ["outcome", "menu"], navigate: { kind: "self" } };
    case "parked":
      return { key: "open-park", kind: "navigation", label: "Resolve", intent: "violet", icon: "resolve", placement: ["outcome", "menu"], navigate: { kind: "self" } };
    case "failed":
      return {
        key: "open-failure",
        kind: "navigation",
        label: "Open failure",
        intent: "destructive",
        icon: "external",
        placement: ["outcome", "menu"],
        navigate: { kind: "self" },
      };
    case "running":
      return ctx.memberCount >= 41
        ? { key: "drill-in", kind: "navigation", label: "Start review", intent: "info", icon: "drill", placement: ["outcome", "menu"], navigate: { kind: "drill" } }
        : null;
    default:
      return null;
  }
}

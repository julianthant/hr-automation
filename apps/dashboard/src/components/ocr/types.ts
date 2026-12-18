export type MatchState =
  | "extracted"
  | "matched"
  | "lookup-pending"
  | "lookup-running"
  | "resolved"
  | "unresolved";

export type MatchSource = "form" | "roster" | "eid-lookup" | "llm" | "form-eid" | "manual";

export type AddressMatch = "match" | "differ" | "missing";

export type Verification =
  | {
      state: "verified";
      hrStatus: string;
      department: string;
      screenshotFilename: string;
      checkedAt: string;
    }
  | {
      state: "inactive";
      hrStatus: string;
      department?: string;
      screenshotFilename: string;
      checkedAt: string;
    }
  | {
      state: "non-hdh";
      hrStatus: string;
      department: string;
      screenshotFilename: string;
      checkedAt: string;
    }
  | { state: "lookup-failed"; error: string; checkedAt: string };

export interface Address {
  street: string;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  country?: string | null;
}

export interface PreviewEmployee {
  name: string;
  firstName?: string | null;
  lastName?: string | null;
  employeeId: string;
  pid?: string | null;
  jobTitle?: string | null;
  workLocation?: string | null;
  supervisor?: string | null;
  workEmail?: string | null;
  personalEmail?: string | null;
  homeAddress?: Address | null;
  homePhone?: string | null;
  cellPhone?: string | null;
}

export interface PreviewEmergencyContact {
  name: string;
  relationship: string;
  primary: boolean;
  sameAddressAsEmployee: boolean;
  address?: Address | null;
  cellPhone?: string | null;
  homePhone?: string | null;
  workPhone?: string | null;
}

export interface PreviewRecord {
  formKind: "oath" | "emergency-contact" | "unknown";
  sourcePage: number;
  employee: PreviewEmployee;
  emergencyContact: PreviewEmergencyContact;
  notes: string[];
  matchState: MatchState;
  matchSource?: MatchSource;
  matchConfidence?: number;
  rosterCandidates?: Array<{ eid: string; name: string; score: number }>;
  addressMatch?: AddressMatch;
  documentType?: "expected" | "unknown";
  originallyMissing?: string[];
  verification?: Verification;
  selected: boolean;
  warnings: string[];
}

export interface FailedPage {
  page: number;
  error: string;
  attemptedKeys: string[];
  pageImagePath: string;
  attempts: number;
}

export interface PageStatusSummary {
  total: number;
  succeeded: number;
  failed: number;
}

export interface PrepareRowData {
  mode: "prepare";
  pdfPath: string;
  pdfOriginalName: string;
  pdfFileId?: string;
  rosterMode: "download" | "existing";
  rosterPath: string;
  pageImagesDir?: string;
  records: PreviewRecord[];
  ocrProvider?: string;
  ocrAttempts?: number;
  ocrCached?: boolean;
  failedPages?: FailedPage[];
  emptyPages?: number[];
  pageStatusSummary?: PageStatusSummary;
}

export function isPrepareRow(e: {
  workflow?: string;
  id?: string;
  data?: Record<string, string>;
}): boolean {
  if (e.workflow === "ocr") return true;
  if (e.id?.startsWith("ocr-prep-")) return true;
  return e.data?.mode === "prepare";
}

export function isResolvedPrepRow(e: {
  workflow?: string;
  id?: string;
  status: string;
  step?: string;
  data?: Record<string, string>;
}): boolean {
  if (e.workflow === "ocr") return isDiscardedPrepRow(e);
  return isApprovedPrepRow(e) || isDiscardedPrepRow(e);
}

export function isApprovedPrepRow(e: {
  workflow?: string;
  id?: string;
  status: string;
  step?: string;
  data?: Record<string, string>;
}): boolean {
  if (!isPrepareRow(e)) return false;
  if (e.status !== "done") return false;
  if (e.step === "approved") return true;
  return e.workflow === "ocr";
}

export function isPrepOperationAnchor(e: {
  workflow?: string;
  id?: string;
  status: string;
  step?: string;
  data?: Record<string, string>;
}): boolean {
  if (e.workflow === "ocr") return false;
  if (e.data?.mode !== "prepare") return false;
  return !isDiscardedPrepRow(e);
}

export function isDiscardedPrepRow(e: {
  workflow?: string;
  id?: string;
  status: string;
  step?: string;
  data?: Record<string, string>;
}): boolean {
  if (!isPrepareRow(e)) return false;
  return e.status === "failed" && e.step === "discarded";
}

function parseRecordsField<T>(raw: string | undefined): T[] | null {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return null;
  }
}

function parseFailedPagesField(raw: string | undefined): FailedPage[] | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FailedPage[]) : undefined;
  } catch {
    return undefined;
  }
}

function parsePageStatusSummaryField(raw: string | undefined): PageStatusSummary | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && typeof (parsed as { total?: unknown }).total === "number") {
      return parsed as PageStatusSummary;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parseEmptyPagesField(raw: string | undefined): number[] | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((n): n is number => typeof n === "number")
      : undefined;
  } catch {
    return undefined;
  }
}

export function parsePrepareRowData(
  rawData: Record<string, string> | undefined,
): PrepareRowData | null {
  if (!rawData) return null;
  if (rawData.mode !== "prepare") return null;
  const records = parseRecordsField<PreviewRecord>(rawData.records);
  if (records === null) return null;
  const failedPages = parseFailedPagesField(rawData.failedPages);
  const pageStatusSummary = parsePageStatusSummaryField(rawData.pageStatusSummary);
  const emptyPages = parseEmptyPagesField(rawData.emptyPages);
  return {
    mode: "prepare",
    pdfPath: rawData.pdfPath ?? "",
    pdfOriginalName: rawData.pdfOriginalName ?? "",
    pdfFileId: rawData.pdfFileId || undefined,
    rosterMode: rawData.rosterMode === "download" ? "download" : "existing",
    rosterPath: rawData.rosterPath ?? "",
    pageImagesDir: rawData.pageImagesDir || undefined,
    records,
    ocrProvider: rawData.ocrProvider,
    ocrAttempts: rawData.ocrAttempts ? Number(rawData.ocrAttempts) : undefined,
    ocrCached: rawData.ocrCached === "true",
    failedPages,
    emptyPages,
    pageStatusSummary,
  };
}

export const RELATIONSHIP_OPTIONS: string[] = [
  "Parent",
  "Sibling",
  "Spouse",
  "Domestic Partner Adult",
  "Domestic Partner Child",
  "Child",
  "Grandchild",
  "Grand Parent",
  "Other Relative",
  "Friend",
  "Neighbor",
  "Roommate",
  "Ward",
  "Medical Provider",
  "Emerg/Detention/Arrest Contact",
  "Contact if Detained/Arrested",
  "Other",
];

export interface VerifyCheck {
  key: string;
  label: string;
  onPaper: boolean;
  paperValue: string | null;
  foundValue: string | null;
  source: "paper" | "crm" | "ucpath" | "i9" | "roster" | null;
  status: "present" | "found" | "missing";
  unavailable?: boolean;
  missingLabel?: string;
}

export type VerifyLookupKind = "person" | "i9";

export function verifyCheckLookupKind(key: string): VerifyLookupKind | null {
  if (key === "officialSigner") return "i9";
  if (
    key === "name" ||
    key === "eid" ||
    key === "employmentDate" ||
    key === "oathDate" ||
    key === "activeStatus"
  ) {
    return "person";
  }
  return null;
}

export interface VerifyPreviewRecord {
  formKind: "oath" | "emergency-contact" | "unknown";
  sourcePage: number;
  printedName?: string | null;
  paperEmployeeId?: string;
  employeeId: string;
  name: string;
  paperEmploymentDate?: string | null;
  paperDateSigned?: string | null;
  employeeSigned?: boolean | null;
  officerSigned?: boolean | null;
  paperOfficialName?: string | null;
  activeStatus?: string;
  personLookupStatus?: "pending" | "running" | "completed" | "failed";
  personLookupTraceId?: string;
  i9LookupStatus?: "pending" | "running" | "completed" | "failed";
  i9LookupTraceId?: string;
  employmentDate?: string;
  oathDate?: string;
  officialSigner?: string;
  officialSignerStatus?: string;
  matchState: MatchState;
  selected: boolean;
  warnings: string[];
  originallyMissing?: string[];
  documentType?: "expected" | "unknown";
  checks: VerifyCheck[];
  matchConfidence?: number;
}

export interface VerifyPrepareRowData {
  mode: "prepare";
  pdfPath: string;
  pdfOriginalName: string;
  pdfFileId?: string;
  rosterMode: "download" | "existing";
  rosterPath: string;
  pageImagesDir?: string;
  records: VerifyPreviewRecord[];
  ocrProvider?: string;
  ocrAttempts?: number;
  ocrCached?: boolean;
  failedPages?: FailedPage[];
  emptyPages?: number[];
  pageStatusSummary?: PageStatusSummary;
}

export function parseVerifyPrepareRowData(
  rawData: Record<string, string> | undefined,
): VerifyPrepareRowData | null {
  if (!rawData) return null;
  if (rawData.mode !== "prepare") return null;
  const records = parseRecordsField<VerifyPreviewRecord>(rawData.records);
  if (records === null) return null;
  const failedPages = parseFailedPagesField(rawData.failedPages);
  const pageStatusSummary = parsePageStatusSummaryField(rawData.pageStatusSummary);
  const emptyPages = parseEmptyPagesField(rawData.emptyPages);
  return {
    mode: "prepare",
    pdfPath: rawData.pdfPath ?? "",
    pdfOriginalName: rawData.pdfOriginalName ?? "",
    pdfFileId: rawData.pdfFileId || undefined,
    rosterMode: rawData.rosterMode === "download" ? "download" : "existing",
    rosterPath: rawData.rosterPath ?? "",
    pageImagesDir: rawData.pageImagesDir || undefined,
    records,
    ocrProvider: rawData.ocrProvider,
    ocrAttempts: rawData.ocrAttempts ? Number(rawData.ocrAttempts) : undefined,
    ocrCached: rawData.ocrCached === "true",
    failedPages,
    emptyPages,
    pageStatusSummary,
  };
}

export interface I9PreviewRecord {
  formKind: "i9 section 1" | "i9 section 2" | "i9 ssn" | "i9" | "unknown";
  sourcePage: number;
  lastName?: string | null;
  firstName?: string | null;
  middleInitial?: string | null;
  dateOfBirth?: string | null;
  ssn?: string | null;
  name: string;
  ucpathFound?: boolean;
  matchedEmplId?: string;
  matchedName?: string;
  personMatchStatus?: "pending" | "running" | "completed" | "failed";
  personMatchTraceId?: string;
  matchState: MatchState;
  selected: boolean;
  warnings: string[];
  originallyMissing?: string[];
  documentType?: "expected" | "unknown";
  checks: VerifyCheck[];
  matchConfidence?: number;
}

export interface I9PrepareRowData {
  mode: "prepare";
  pdfPath: string;
  pdfOriginalName: string;
  pdfFileId?: string;
  rosterMode: "download" | "existing";
  rosterPath: string;
  pageImagesDir?: string;
  records: I9PreviewRecord[];
  ocrProvider?: string;
  ocrAttempts?: number;
  ocrCached?: boolean;
  failedPages?: FailedPage[];
  emptyPages?: number[];
  pageStatusSummary?: PageStatusSummary;
}

export function parseI9PrepareRowData(
  rawData: Record<string, string> | undefined,
): I9PrepareRowData | null {
  if (!rawData) return null;
  if (rawData.mode !== "prepare") return null;
  const records = parseRecordsField<I9PreviewRecord>(rawData.records);
  if (records === null) return null;
  const failedPages = parseFailedPagesField(rawData.failedPages);
  const pageStatusSummary = parsePageStatusSummaryField(rawData.pageStatusSummary);
  const emptyPages = parseEmptyPagesField(rawData.emptyPages);
  return {
    mode: "prepare",
    pdfPath: rawData.pdfPath ?? "",
    pdfOriginalName: rawData.pdfOriginalName ?? "",
    pdfFileId: rawData.pdfFileId || undefined,
    rosterMode: rawData.rosterMode === "download" ? "download" : "existing",
    rosterPath: rawData.rosterPath ?? "",
    pageImagesDir: rawData.pageImagesDir || undefined,
    records,
    ocrProvider: rawData.ocrProvider,
    ocrAttempts: rawData.ocrAttempts ? Number(rawData.ocrAttempts) : undefined,
    ocrCached: rawData.ocrCached === "true",
    failedPages,
    emptyPages,
    pageStatusSummary,
  };
}

export type OathMatchState =
  | "extracted"
  | "matched"
  | "lookup-pending"
  | "lookup-running"
  | "resolved"
  | "unresolved";

export type OathMatchSource = "roster" | "eid-lookup" | "llm" | "form-eid" | "manual";

export interface OathPreviewRecord {
  formKind: "oath" | "emergency-contact" | "unknown";
  sourcePage: number;
  rowIndex: number;
  printedName: string;
  firstName?: string | null;
  lastName?: string | null;
  employeeSigned: boolean;
  officerSigned?: boolean | null;
  dateSigned: string | null;
  notes: string[];
  employeeId: string;
  matchState: OathMatchState;
  matchSource?: OathMatchSource;
  matchConfidence?: number;
  rosterCandidates?: Array<{ eid: string; name: string; score: number }>;
  documentType?: "expected" | "unknown";
  originallyMissing?: string[];
  verification?: Verification;
  selected: boolean;
  warnings: string[];
}

export interface OathPrepareRowData {
  mode: "prepare";
  pdfPath: string;
  pdfOriginalName: string;
  pdfFileId?: string;
  rosterPath: string;
  pageImagesDir?: string;
  records: OathPreviewRecord[];
  ocrProvider?: string;
  ocrAttempts?: number;
  ocrCached?: boolean;
  failedPages?: FailedPage[];
  emptyPages?: number[];
  pageStatusSummary?: PageStatusSummary;
}

export function parseOathPrepareRowData(
  rawData: Record<string, string> | undefined,
): OathPrepareRowData | null {
  if (!rawData) return null;
  if (rawData.mode !== "prepare") return null;
  const records = parseRecordsField<OathPreviewRecord>(rawData.records);
  if (records === null) return null;
  const failedPages = parseFailedPagesField(rawData.failedPages);
  const pageStatusSummary = parsePageStatusSummaryField(rawData.pageStatusSummary);
  const emptyPages = parseEmptyPagesField(rawData.emptyPages);
  return {
    mode: "prepare",
    pdfPath: rawData.pdfPath ?? "",
    pdfOriginalName: rawData.pdfOriginalName ?? "",
    pdfFileId: rawData.pdfFileId || undefined,
    rosterPath: rawData.rosterPath ?? "",
    pageImagesDir: rawData.pageImagesDir || undefined,
    records,
    ocrProvider: rawData.ocrProvider,
    ocrAttempts: rawData.ocrAttempts ? Number(rawData.ocrAttempts) : undefined,
    ocrCached: rawData.ocrCached === "true",
    failedPages,
    emptyPages,
    pageStatusSummary,
  };
}

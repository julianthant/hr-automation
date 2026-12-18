import { z } from "zod/v4";
import { log } from "@hr-automation/tracker/log";
import {
  displayPersonName,
  normalizePersonNameForCompare,
} from "@hr-automation/domain/identity/person-name";
import { levenshteinDistance } from "@hr-automation/domain/matching/levenshtein";
import type { OcrFormSpec, LookupKind } from "@hr-automation/contracts/ocr/form";
import { VerifyCheckSchema, type VerifyCheck } from "./verify.js";
import {
  DocumentTypeSchema,
  MatchStateSchema,
  isForceResearchFlagRecord,
} from "@hr-automation/contracts/ocr/review";

const I9_FORM_KINDS = ["i9 section 1", "i9 section 2", "i9 ssn", "unknown"] as const;
export type I9FormKind = (typeof I9_FORM_KINDS)[number];

const I9FormKindSchema = z.preprocess((v) => {
  if (typeof v === "string" && (I9_FORM_KINDS as readonly string[]).includes(v)) return v;
  if (v === "i9") return "i9 section 1";
  if (v !== undefined) {
    log.warn(
      `[i9] unrecognized formKind ${JSON.stringify(v)} — coercing to "unknown" so the record still surfaces for review`,
    );
  }
  return "unknown";
}, z.enum(I9_FORM_KINDS));

export function isI9Section1(rec: { formKind?: string | null }): boolean {
  return rec.formKind === "i9 section 1";
}

export const I9OcrRecordSchema = z.object({
  formKind: I9FormKindSchema,
  sourcePage: z.number().int().positive(),
  lastName: z.string().nullable().optional(),
  firstName: z.string().nullable().optional(),
  middleInitial: z.string().nullable().optional(),
  dateOfBirth: z.string().nullable().optional(),
  ssn: z.string().nullable().optional(),
  hireDate: z.string().nullable().optional(),
  documentType: DocumentTypeSchema,
  originallyMissing: z.array(z.string()).default([]),
  illegible: z.array(z.string()).default([]),
  notes: z.array(z.string()).default([]),
});
export type I9OcrRecord = z.infer<typeof I9OcrRecordSchema>;

export const I9OcrOutputSchema = z.array(I9OcrRecordSchema);
export type I9OcrOutput = z.infer<typeof I9OcrOutputSchema>;

export const I9PreviewRecordSchema = I9OcrRecordSchema.extend({
  name: z.string().default(""),
  ucpathFound: z.boolean().optional(),
  matchedEmplId: z.string().optional(),
  matchedName: z.string().optional(),
  section2Name: z.string().nullable().optional(),
  section2DocNumber: z.string().nullable().optional(),
  section2HireDate: z.string().nullable().optional(),
  section1Page: z.number().optional(),
  section2Page: z.number().optional(),
  ssnPage: z.number().optional(),
  ppsEid: z.string().optional(),
  ppsEidPadded: z.string().optional(),
  rosterEmplId: z.string().optional(),
  i9SeparationDate: z.string().optional(),
  extractedBy: z.string().optional(),
  corroboration: z.enum(["confirmed", "disputed", "unavailable"]).default("unavailable"),
  disputedFields: z.array(z.string()).default([]),
  orphanSection2: z.boolean().default(false),
  personMatchStatus: z.enum(["pending", "running", "completed", "failed"]).optional(),
  personMatchTraceId: z.string().optional(),
  matchState: MatchStateSchema,
  selected: z.boolean(),
  warnings: z.array(z.string()),
  forceResearch: z.boolean().optional(),
  checks: z.array(VerifyCheckSchema).default([]),
});
export type I9PreviewRecord = z.infer<typeof I9PreviewRecordSchema>;

function i9OcrPrompt(): string {
  return `You are an OCR system. Extract structured data from the attached PDF.

The PDF is a stack of scanned USCIS Form I-9 (Employment Eligibility Verification) documents. Classify each page as exactly one of:
- "i9 section 1" — a Form I-9 page whose SECTION 1 (Employee Information and Attestation) is visible: it carries the employee's last name, first name, middle initial, date of birth, and U.S. Social Security Number.
- "i9 section 2" — the employer's "Section 2. Employer or Authorized Representative Review and Verification" sheet: it re-writes the employee's name at the top, lists the documents examined (Lists A/B/C), and carries "The employee's first day of employment".
- "i9 ssn" — an SSN-bearing SUPPLEMENTAL sheet about one employee that is not an I-9 page itself, e.g. a UCRS 419 "Statement Concerning Your Employment in a University Position Not Covered by Social Security": it carries the employee's name, Social Security Number, and a date of hire.
- "unknown" — anything else: Lists of Acceptable Documents, instructions, blank or irrelevant pages.

For each page produce exactly one record. Every record has the SAME fields; which ones are filled depends on the page kind.

OUTPUT SHAPE (CRITICAL — must be a FLAT JSON ARRAY at the top level):

\`\`\`json
[
  { "formKind": "i9 section 1", "sourcePage": 1, "lastName": "Doe", "firstName": "Jane", "middleInitial": "A", "dateOfBirth": "04/01/1998", "ssn": "000000000", "hireDate": null, "documentType": "expected", "originallyMissing": [], "illegible": [], "notes": [] },
  { "formKind": "i9 section 2", "sourcePage": 2, "lastName": "Doe", "firstName": "Jane", "middleInitial": "A", "dateOfBirth": null, "ssn": "000000000", "hireDate": "04/17/2018", "documentType": "expected", "originallyMissing": [], "illegible": [], "notes": [] },
  { "formKind": "unknown", "sourcePage": 3, "lastName": null, "firstName": null, "middleInitial": null, "dateOfBirth": null, "ssn": null, "hireDate": null, "documentType": "unknown", "originallyMissing": [], "illegible": [], "notes": [] }
]
\`\`\`

Do NOT wrap records in a page object. Do NOT nest under "records" or "data" keys. The top-level value MUST be a JSON array. Each element is exactly one record.

═══ ACCURACY RULE — READ THIS FIRST ═══
These values are used to search a real HR system. A single wrong DIGIT does not
produce a wrong answer — it produces NO answer, which is indistinguishable from
"this person does not work here". A guess is therefore WORSE than an admission.

So, for the SSN and the DATE OF BIRTH specifically:
- Transcribe ONLY digits you can actually SEE. Do not infer, complete, or
  "clean up" a number. Do not assume a plausible value.
- If ANY digit of the SSN is smudged, cut off, overwritten, ambiguous, or you
  are otherwise not confident of it: set the WHOLE field to null and add the
  field name to "illegible". The same for the date of birth.
- Handwritten digits in boxed fields are commonly confused: 0/6, 9/4, 8/9, 1/7,
  3/5. If you are choosing between two digits, you are NOT confident — null it
  and list it in "illegible".
- Never round a 2-digit year into a century. If the year is written "94", that
  is not "1974" and not "1994" — report what you see or null it.
It is CORRECT and EXPECTED to return null here. A null costs the operator one
manual check. A wrong digit silently reports a real employee as a stranger.

For EVERY record:
- formKind: one of "i9 section 1", "i9 section 2", "i9 ssn", "unknown" per the classification above.
- sourcePage: the 1-indexed page number.
- lastName / firstName / middleInitial: the EMPLOYEE's name as THIS PAGE writes it. On "i9 section 1": the Section 1 name fields ONLY (labeled "Last Name (Family Name)", "First Name (Given Name)", "Middle Initial"). On "i9 section 2": the "Employee Last Name, First Name and Middle Initial from Section 1" line at the TOP of the sheet — NEVER the employer/authorized representative's own name from the Certification block. On "i9 ssn": the sheet's employee-name field. Attempt a best-guess transcription of handwritten NAMES — speak the name out loud as you read it — but transcribe the WHOLE name: do not drop a trailing letter ("Kimi" is not "Kim") and do not drop a compound surname ("Torres Perez" is not "Perez"). If the name is genuinely unreadable, null it and add "lastName"/"firstName" to "illegible". Only set null WITHOUT listing it in "illegible" when the field is genuinely BLANK. All three are null on "unknown" pages.
- dateOfBirth: the Section 1 "Date of Birth (mm/dd/yyyy)" value, exactly as printed. Subject to the ACCURACY RULE above. Do NOT confuse it with the employee's signature date or the employment start date. Null on every other page kind.
- ssn: the SSN THIS PAGE carries, subject to the ACCURACY RULE above; null when blank, masked, or not confidently legible. On "i9 section 1": the "U.S. Social Security Number" value. On "i9 section 2": the "Document Number" under LIST C **only when the List C document is a Social Security card** (its title mentions "Social Security" / "SS") — that number IS the employee's SSN as written by the employer; null when List C is anything else (birth certificate, etc.). On "i9 ssn": the sheet's Social Security Number field.
- hireDate: the employment-start date THIS PAGE carries, exactly as printed, subject to the ACCURACY RULE (same digit discipline as dateOfBirth). On "i9 section 2": "The employee's first day of employment (mm/dd/yyyy)" from the Certification block. On "i9 ssn": the sheet's "Date of Hire". Null on "i9 section 1" and "unknown" pages, and when blank or illegible.
- documentType: "expected" for any real I-9 / SSN-sheet page ("i9 section 1", "i9 section 2", "i9 ssn"); "unknown" for anything else.
- originallyMissing: expected field names that were genuinely BLANK on the paper. Use [] when nothing was missing.
- illegible: field names that ARE written on the paper but you could NOT read confidently ("ssn", "dateOfBirth", "lastName", "firstName", "hireDate"). Use [] when everything was legible. NEVER put a field in both "originallyMissing" and "illegible".
- notes: free-form observations, or [].

Output ONLY the valid JSON array. No commentary, no markdown fences, no wrapper object.`;
}

function nonEmpty(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length === 0 ? null : t;
}

export function normalizeI9Ssn(v: unknown): string | null {
  const raw = nonEmpty(v);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  return /^\d{9}$/.test(digits) ? digits : null;
}

export function normalizeI9Dob(v: unknown): string | null {
  const raw = nonEmpty(v);
  if (!raw) return null;
  const m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/.exec(raw);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}/${String(year)}`;
}

export function buildI9DisplayName(rec: {
  lastName?: string | null;
  firstName?: string | null;
  middleInitial?: string | null;
}): string {
  const last = nonEmpty(rec.lastName);
  const first = nonEmpty(rec.firstName);
  const middle = nonEmpty(rec.middleInitial);
  if (!last && !first) return "";
  const given = [first, middle].filter(Boolean).join(" ");
  return displayPersonName(last && given ? `${last}, ${given}` : (last ?? given ?? ""));
}

function nameTokens(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .replace(/[.,]/g, " ")
      .split(/[\s-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 1),
  );
}

export function i9NamesShareToken(a: string, b: string): boolean {
  const ta = nameTokens(a);
  if (ta.size === 0) return false;
  for (const t of nameTokens(b)) if (ta.has(t)) return true;
  return false;
}

const TOKEN_MATCH_FLOOR = 0.6;
const MIN_PAIR_SCORE = 0.45;

function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const max = Math.max(a.length, b.length);
  if (max === 0) return 0;
  return 1 - levenshteinDistance(a, b) / max;
}

export function i9NamePairScore(a: string, b: string): number {
  const ta = [...nameTokens(a)];
  const tb = [...nameTokens(b)];
  if (ta.length === 0 || tb.length === 0) return 0;
  let total = 0;
  for (const t of ta) {
    let best = 0;
    for (const u of tb) best = Math.max(best, tokenSimilarity(t, u));
    if (best >= TOKEN_MATCH_FLOOR) total += best;
  }
  return total / Math.max(ta.length, tb.length);
}

export function i9SheetName(sheet: I9PreviewRecord): string {
  return nonEmpty(sheet.name) ?? buildI9DisplayName(sheet);
}

export function pairI9Section2Sheets(
  section1s: I9PreviewRecord[],
  sheets: I9PreviewRecord[],
): Map<I9PreviewRecord, I9PreviewRecord> {
  const scored: Array<{ rec: I9PreviewRecord; sheet: I9PreviewRecord; score: number }> = [];
  for (const rec of section1s) {
    const ourName = nonEmpty(rec.name) ?? buildI9DisplayName(rec);
    if (!ourName) continue;
    for (const sheet of sheets) {
      const score = i9NamePairScore(ourName, i9SheetName(sheet));
      if (score >= MIN_PAIR_SCORE) scored.push({ rec, sheet, score });
    }
  }
  scored.sort(
    (x, y) =>
      y.score - x.score
      || Math.abs(x.rec.sourcePage - x.sheet.sourcePage)
        - Math.abs(y.rec.sourcePage - y.sheet.sourcePage),
  );

  const paired = new Map<I9PreviewRecord, I9PreviewRecord>();
  const claimedSheets = new Set<I9PreviewRecord>();
  for (const { rec, sheet, score: _score } of scored) {
    if (paired.has(rec) || claimedSheets.has(sheet)) continue;
    paired.set(rec, sheet);
    claimedSheets.add(sheet);
  }
  return paired;
}

function ssnDigits(v: unknown): string {
  const raw = nonEmpty(v);
  if (!raw) return "";
  const d = raw.replace(/\D/g, "");
  return /^\d{9}$/.test(d) ? d : "";
}

export function corroborateI9Records(records: I9PreviewRecord[]): I9PreviewRecord[] {
  const sheets = records.filter(
    (r) => r.formKind === "i9 section 2" && i9SheetName(r) !== "",
  );
  const ssnSheets = records.filter(
    (r) => r.formKind === "i9 ssn" && i9SheetName(r) !== "",
  );
  const section1s = records.filter((r) => isI9Section1(r));
  const pairs = pairI9Section2Sheets(section1s, sheets);
  const ssnPairs = pairI9Section2Sheets(section1s, ssnSheets);
  const claimed = new Set<I9PreviewRecord>(pairs.values());
  const claimedSsn = new Set<I9PreviewRecord>(ssnPairs.values());

  for (const rec of records) {
    if (!isI9Section1(rec)) continue;
    const sheet = pairs.get(rec);
    const ssnSheet = ssnPairs.get(rec);
    if (!sheet && !ssnSheet) {
      rec.corroboration = "unavailable";
      rec.disputedFields = [];
      continue;
    }

    const disputed: string[] = [];
    for (const [kindLabel, s] of [
      ["Section 2", sheet],
      ["SSN sheet", ssnSheet],
    ] as const) {
      if (!s) continue;
      if (kindLabel === "Section 2") {
        rec.section2Page = s.sourcePage;
      } else {
        rec.ssnPage = s.sourcePage;
      }
      s.section1Page = rec.sourcePage;

      const ours = ssnDigits(rec.ssn);
      const theirs = ssnDigits(s.ssn);
      if (ours && theirs && ours !== theirs && !disputed.includes("ssn")) {
        disputed.push("ssn");
        rec.warnings.push(
          `SSN disagrees with the employer's ${kindLabel} (page ${s.sourcePage}): Section 1 reads ${maskSsn(ours)}, `
          + `the ${kindLabel} reads ${maskSsn(theirs)}. The SSN was NOT used to search UCPath — verify it against the scan.`,
        );
      }

      const sheetName = i9SheetName(s);
      const ourLast = nonEmpty(rec.lastName);
      if (ourLast && sheetName && !nameTokens(sheetName).has(ourLast.toLowerCase()) && !disputed.includes("lastName")) {
        disputed.push("lastName");
        rec.warnings.push(
          `Last name disagrees with the employer's ${kindLabel} (page ${s.sourcePage}): `
          + `Section 1 reads "${ourLast}", the ${kindLabel} reads "${sheetName}". Verify against the scan.`,
        );
      }

      const hire = nonEmpty(s.hireDate);
      if (hire && (kindLabel === "Section 2" || !nonEmpty(rec.hireDate))) {
        rec.hireDate = normalizeI9Dob(hire) ?? hire;
      }
    }

    rec.disputedFields = disputed;
    rec.corroboration = disputed.length > 0 ? "disputed" : "confirmed";
  }

  for (const sheet of sheets) {
    if (claimed.has(sheet)) continue;
    sheet.orphanSection2 = true;
    sheet.warnings.push(
      `Section 2 for "${i9SheetName(sheet)}" is in the packet but its Section 1 page is NOT — `
      + `this person could not be checked against UCPath. Locate the missing Section 1 page.`,
    );
  }
  for (const s of ssnSheets) {
    if (claimedSsn.has(s)) continue;
    s.warnings.push(
      `SSN sheet for "${i9SheetName(s)}" matched no Section 1 page in this packet — verify whose record it belongs to.`,
    );
  }
  return records;
}

function maskSsn(digits: string): string {
  return `${digits.slice(0, 3)}-**-*${digits.slice(-2)}`;
}

export type I9PersonMatchInput = {
  lastName: string;
  firstName: string;
  ssn?: string;
  dob?: string;
  parentSubject?: string;
};

export function buildI9PersonMatchInput(
  rec: Pick<I9PreviewRecord, "lastName" | "firstName" | "dateOfBirth" | "ssn">
    & { disputedFields?: string[] },
  ctx: { parentSubject?: string },
): I9PersonMatchInput | null {
  const lastName = nonEmpty(rec.lastName);
  const firstName = nonEmpty(rec.firstName);
  if (!lastName || !firstName) return null;
  const disputed = new Set(rec.disputedFields ?? []);
  const ssn = disputed.has("ssn") ? null : normalizeI9Ssn(rec.ssn);
  const dob = disputed.has("dateOfBirth") ? null : normalizeI9Dob(rec.dateOfBirth);
  if (!ssn && !dob) return null;
  return {
    lastName,
    firstName,
    ...(ssn ? { ssn } : {}),
    ...(dob ? { dob } : {}),
    ...(ctx.parentSubject ? { parentSubject: ctx.parentSubject } : {}),
  };
}

export function i9SecondOpinionRank(
  rec: Pick<I9PreviewRecord, "lastName" | "firstName" | "dateOfBirth" | "ssn">
    & { disputedFields?: string[] },
): number {
  const input = buildI9PersonMatchInput(rec, {});
  if (!input) return 1;
  return input.ssn ? 3 : 2;
}

export function isI9SecondOpinionSuspect(rec: I9PreviewRecord): boolean {
  if (!isI9Section1(rec)) return false;
  return i9SecondOpinionRank(rec) === 1 || (rec.illegible ?? []).length > 0;
}

export function applyPersonMatchToI9Record(
  rec: I9PreviewRecord,
  data: Record<string, string> | undefined,
): I9PreviewRecord {
  const found = nonEmpty(data?.found);
  if (found === "true") rec.ucpathFound = true;
  else if (found === "false") rec.ucpathFound = false;
  const matchedEmplId = nonEmpty(data?.matchedEmplId);
  if (matchedEmplId) rec.matchedEmplId = matchedEmplId;
  const matchedName = nonEmpty(data?.matchedName);
  if (matchedName) rec.matchedName = matchedName;
  return rec;
}

export function buildI9Checks(rec: I9PreviewRecord): VerifyCheck[] {
  const paperName = nonEmpty(rec.name) ?? (buildI9DisplayName(rec) || null);
  const paperDob = nonEmpty(rec.dateOfBirth);
  const paperSsn = nonEmpty(rec.ssn);
  const hireDate = nonEmpty(rec.hireDate);
  const ppsEid = nonEmpty(rec.ppsEid);
  const ucpathId = nonEmpty(rec.rosterEmplId);
  const sepDate = nonEmpty(rec.i9SeparationDate);

  const mkPaper = (key: string, label: string, paperValue: string | null): VerifyCheck => ({
    key,
    label,
    onPaper: paperValue !== null,
    paperValue,
    foundValue: null,
    source: "paper",
    status: paperValue !== null ? "present" : "missing",
  });

  const mkRoster = (key: string, label: string, value: string | null): VerifyCheck => ({
    key,
    label,
    onPaper: false,
    paperValue: null,
    foundValue: value,
    source: "roster",
    status: value !== null ? "found" : "missing",
    ...(value === null ? { missingLabel: "Not on Action History" } : {}),
  });

  const rosterMatched = ppsEid !== null || nonEmpty(rec.rosterEmplId) !== null || sepDate !== null;
  const rosterNameCheck: VerifyCheck = {
    key: "rosterNameMatch",
    label: "On Action History roster (by name)?",
    onPaper: false,
    paperValue: null,
    foundValue: rosterMatched ? "Yes" : null,
    source: "roster",
    status: rosterMatched ? "found" : "missing",
    ...(rosterMatched ? {} : { missingLabel: "No name match — UCPath check runs next" }),
  };

  const section1Check: VerifyCheck = {
    key: "section1Present",
    label: "Section 1 present",
    onPaper: true,
    paperValue: rec.orphanSection2 ? null : `Yes — page ${rec.sourcePage}`,
    foundValue: null,
    source: "paper",
    status: rec.orphanSection2 ? "missing" : "present",
    ...(rec.orphanSection2
      ? { missingLabel: "MISSING — this person was never checked against UCPath" }
      : {}),
  };
  const section2Check: VerifyCheck = {
    key: "section2Present",
    label: "Section 2 present",
    onPaper: true,
    paperValue: rec.section2Page !== undefined ? `Yes — page ${rec.section2Page}` : null,
    foundValue: null,
    source: "paper",
    status: rec.section2Page !== undefined ? "present" : "missing",
    ...(rec.section2Page === undefined
      ? { missingLabel: "Not found — this read could not be cross-checked" }
      : {}),
  };

  return [
    mkPaper("name", "Employee Name", paperName),
    mkRoster("ppsEid", "PPS ID", ppsEid),
    mkRoster("ucpathEmplId", "UCPATH Employee ID", ucpathId),
    mkPaper("hireDate", "Hire Date (from I-9)", hireDate),
    mkRoster("i9SeparationDate", "Separation Date", sepDate),
    rosterNameCheck,
    mkPaper("dob", "Date of Birth", paperDob),
    mkPaper("ssn", "SSN", paperSsn),
    section1Check,
    section2Check,
    mkPaper("corroboration", "Cross-check vs Section 2", corroborationLabel(rec)),
  ];
}

function corroborationLabel(rec: I9PreviewRecord): string | null {
  if (rec.corroboration === "confirmed") return "Confirmed — both pages agree";
  if (rec.corroboration === "disputed") {
    return `DISPUTED on ${rec.disputedFields.join(", ")} — not used to search`;
  }
  return null;
}

export const i9OcrFormSpec: OcrFormSpec<I9OcrRecord, I9PreviewRecord> = {
  formType: "i9",
  label: "I-9 (UCPath check)",
  description:
    "Scanned Form I-9 packets. Reads each person's Section 1 + Section 2 pages, matches the Action History roster by name, then fans out one separations i9-check task per person to search UCPath and fill the retention tracker. Read-only — no UCPath writes.",

  get prompt(): string {
    return i9OcrPrompt();
  },
  ocrRecordSchema: I9OcrRecordSchema,
  ocrArraySchema: I9OcrOutputSchema,
  schemaName: "i9-batch",

  async matchRecord({ record }): Promise<I9PreviewRecord> {
    const rec: I9PreviewRecord = {
      ...record,
      formKind: record.formKind ?? "unknown",
      name: buildI9DisplayName(record),
      documentType: record.documentType ?? "expected",
      originallyMissing: record.originallyMissing ?? [],
      illegible: record.illegible ?? [],
      notes: record.notes ?? [],
      matchState: "extracted",
      selected: true,
      warnings: [],
      checks: [],
      corroboration: "unavailable",
      disputedFields: [],
      orphanSection2: false,
    };
    rec.checks = buildI9Checks(rec);
    return rec;
  },

  needsLookup(): LookupKind {
    return null;
  },

  applyDisambiguation({ record }): I9PreviewRecord {
    return record;
  },

  carryForwardKey(record): string {
    return normalizePersonNameForCompare(record.name ?? "");
  },

  applyCarryForward({ v2 }): I9PreviewRecord {
    return v2;
  },

  isForceResearchFlag: isForceResearchFlagRecord,

  completeDelegatedRun: true,

  rosterMode: "optional",
  traceCode: "ic",

  secondOpinion: {
    isSuspect: isI9SecondOpinionSuspect,
    reason: (rec) =>
      (rec.illegible ?? []).length > 0
        ? `the first model could not read ${rec.illegible.join(", ")} on this scan`
        : !nonEmpty(rec.lastName) || !nonEmpty(rec.firstName)
          ? "Section 1 name is missing or unreadable"
          : "has no usable SSN or mm/dd/yyyy date of birth to search UCPath",
    readName: (rec) => nonEmpty(rec.name) ?? buildI9DisplayName(rec),
    rank: i9SecondOpinionRank,
  },

  placeholderFields(): Record<string, unknown> {
    return {
      formKind: "unknown",
      lastName: null,
      firstName: null,
      middleInitial: null,
      dateOfBirth: null,
      ssn: null,
      hireDate: null,
      illegible: [],
      corroboration: "unavailable",
      disputedFields: [],
      orphanSection2: false,
      name: "",
      checks: [],
    };
  },

  async enrichRecords(input): Promise<I9PreviewRecord[]> {
    const { records } = input;

    corroborateI9Records(records);
    const corroborated = records.filter((r) => r.corroboration === "confirmed").length;
    const disputed = records.filter((r) => r.corroboration === "disputed");
    const orphans = records.filter((r) => r.orphanSection2);
    log.step({
      message:
        `[i9/corroborate] ${corroborated} record(s) confirmed by their Section 2 sheet, `
        + `${disputed.length} DISPUTED, ${orphans.length} orphan Section 2 sheet(s) (no Section 1 page in the packet)`,
      category: "ocr",
    });
    for (const rec of disputed) {
      log.warn(
        `[i9/corroborate] page ${rec.sourcePage} "${nonEmpty(rec.name) ?? buildI9DisplayName(rec)}": `
        + `Section 1 and Section 2 disagree on ${rec.disputedFields.join(", ")} — `
        + `disputed field(s) will NOT be used to search UCPath`,
      );
    }
    for (const rec of orphans) {
      log.warn(
        `[i9/corroborate] page ${rec.sourcePage}: Section 2 for "${i9SheetName(rec)}" has no Section 1 page in this packet — that person cannot be checked`,
      );
    }
    input.emitProgress(records);

    const { loadEmployeeActionHistory, crossRefI9Record, applyActionHistoryToI9Record } =
      await import("@hr-automation/services/matching/employee-action-history");
    const actionHistory = await loadEmployeeActionHistory();
    log.step({
      message: `[i9/action-history] loaded ${actionHistory.byEmplId.size} Empl ID(s)`,
      category: "ocr",
    });

    let xrefHits = 0;
    let xrefMisses = 0;
    for (let idx = 0; idx < records.length; idx++) {
      const rec = records[idx];
      const xref = crossRefI9Record(rec, actionHistory);
      applyActionHistoryToI9Record(rec, xref);
      if (isI9Section1(rec)) {
        if (xref.ppsEid || xref.rosterEmplId) xrefHits += 1;
        else xrefMisses += 1;

        const searchable =
          buildI9PersonMatchInput(rec, {}) !== null
          || (nonEmpty(rec.name) ?? buildI9DisplayName(rec)) !== "";
        if (!searchable) {
          rec.matchState = "unresolved";
          rec.warnings.push(
            "Cannot check against UCPath: no legible name on this I-9 — verify the scan",
          );
        } else {
          if (buildI9PersonMatchInput(rec, {}) === null) {
            rec.warnings.push(
              "No usable SSN or mm/dd/yyyy date of birth — UCPath will be searched by name only",
            );
          }
          rec.matchState = "resolved";
        }
      }
      rec.checks = buildI9Checks(rec);
    }

    const xrefTotal = xrefHits + xrefMisses;
    if (xrefTotal > 0 && xrefHits === 0) {
      log.warn({
        message:
          `[i9/action-history] cross-ref matched 0 of ${xrefTotal} I-9 record(s) against `
          + `the Action History export — PPS EID and Separation Date will be BLANK on every row. `
          + `This roster contains none of the scanned people; check that the Action History export `
          + `covers their department / employee class / job action, not a narrower slice.`,
        category: "ocr",
      });
    } else {
      log.step({
        message: `[i9/action-history] cross-ref matched ${xrefHits} of ${xrefTotal} I-9 record(s)`,
        category: "ocr",
      });
    }

    const searchableCount = records.filter(
      (rec) => isI9Section1(rec) && rec.matchState === "resolved",
    ).length;
    log.success({
      message:
        `[i9/enrich] complete records=${records.length} rosterNameMatches=${xrefHits} `
        + `searchable=${searchableCount} — UCPath person searches run next as separations member tasks`,
      category: "ocr",
      occasion: "completed",
      subject: "i9-enrichment",
    });

    input.emitProgress(records);
    return records;
  },
};

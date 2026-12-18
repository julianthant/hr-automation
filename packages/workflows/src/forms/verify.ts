import { loadPersonLookup, loadI9Lookup } from "../catalog.js";
import { z } from "zod/v4";
import { log } from "@hr-automation/tracker/log";
import { normalizeUcpathEmployeeId } from "@hr-automation/domain/identity/eid";
import { normalizePersonNameForCompare } from "@hr-automation/domain/identity/person-name";
import { runOptionsToDaemonFlags } from "@hr-automation/contracts/run-options";
import { buildTraceId } from "@hr-automation/domain/queue-trace-id";
import { parsePersonOrgNameInput } from "@hr-automation/systems/ucpath/person-org-summary";
import {
  patchOcrRecordFromEidLookupOutcome,
  patchOcrRecordUnresolved,
} from "@hr-automation/services/ocr/eid-lookup-results";
import { applyPersonLookupNameToOcrRecord } from "@hr-automation/domain/identity/ocr-person-name";
import { isChildWatchError, type ChildOutcome } from "@hr-automation/runtime/watch-child-runs";
import {
  isOcrPrepareAbortRequested,
  isOperatorDiscardAbortError,
} from "@hr-automation/services/ocr/prepare-abort";
import { fanOutAndWatch, type FanOutResult } from "@hr-automation/services/ocr/fan-out";
import type { OcrFormSpec, LookupKind } from "@hr-automation/contracts/ocr/form";
import {
  DocumentTypeSchema,
  MatchStateSchema,
  VerificationSchema,
  assertCarryForwardKindCompatible,
  isForceResearchFlagRecord,
  ocrChildItemIdPrefix,
} from "@hr-automation/contracts/ocr/review";

const VERIFY_FORM_KINDS = ["oath", "emergency-contact", "unknown"] as const;

const VerifyFormKindSchema = z.preprocess((v) => {
  if (typeof v === "string" && (VERIFY_FORM_KINDS as readonly string[]).includes(v)) return v;
  if (v !== undefined) {
    log.warn(
      `[verify] unrecognized formKind ${JSON.stringify(v)} — coercing to "unknown" so the record still surfaces for review`,
    );
  }
  return "unknown";
}, z.enum(VERIFY_FORM_KINDS));

export const VerifyOcrRecordSchema = z.object({
  formKind: VerifyFormKindSchema,
  sourcePage: z.number().int().positive(),
  printedName: z.string().nullable().optional(),
  employeeId: z.string().nullable().optional(),
  paperEmploymentDate: z.string().nullable().optional(),
  paperDateSigned: z.string().nullable().optional(),
  employeeSigned: z.boolean().nullable().optional(),
  officerSigned: z.boolean().nullable().optional(),
  paperOfficialName: z.string().nullable().optional(),
  documentType: DocumentTypeSchema,
  originallyMissing: z.array(z.string()).default([]),
  notes: z.array(z.string()).default([]),
});
export type VerifyOcrRecord = z.infer<typeof VerifyOcrRecordSchema>;

export const VerifyOcrOutputSchema = z.array(VerifyOcrRecordSchema);
export type VerifyOcrOutput = z.infer<typeof VerifyOcrOutputSchema>;

export const VerifyCheckSchema = z.object({
  key: z.string(),
  label: z.string(),
  onPaper: z.boolean(),
  paperValue: z.string().nullable(),
  foundValue: z.string().nullable(),
  source: z.enum(["paper", "crm", "ucpath", "i9", "roster"]).nullable(),
  status: z.enum(["present", "found", "missing"]),
  unavailable: z.boolean().optional(),
  missingLabel: z.string().optional(),
});
export type VerifyCheck = z.infer<typeof VerifyCheckSchema>;

export const VerifyPreviewRecordSchema = VerifyOcrRecordSchema.extend({
  name: z.string().default(""),
  paperEmployeeId: z.string().optional(),
  employeeId: z.string().default(""),
  activeStatus: z.string().optional(),
  personLookupStatus: z.enum(["pending", "running", "completed", "failed"]).optional(),
  personLookupTraceId: z.string().optional(),
  i9LookupStatus: z.enum(["pending", "running", "completed", "failed"]).optional(),
  i9LookupTraceId: z.string().optional(),
  employmentDate: z.string().optional(),
  oathDate: z.string().optional(),
  officialSigner: z.string().optional(),
  officialSignerStatus: z.string().optional(),
  matchState: MatchStateSchema,
  selected: z.boolean(),
  warnings: z.array(z.string()),
  verification: VerificationSchema.optional(),
  forceResearch: z.boolean().optional(),
  checks: z.array(VerifyCheckSchema).default([]),
});
export type VerifyPreviewRecord = z.infer<typeof VerifyPreviewRecordSchema>;

function verifyOcrPrompt(): string {
  return `You are an OCR system. Extract structured data from the attached PDF.

The PDF is a MIXED stack of scanned forms — each page is either:
- "oath" — a UC loyalty oath / patent acknowledgment form (UPAY585, UPAY586, or a multi-row oath sign-in sheet).
- "emergency-contact" — a UCSD Recruitment & Retention (R&R) Emergency Contact Information form.
- "unknown" — blank, irrelevant, or not one of the above.

For each page produce exactly one record (multi-row oath sign-in sheets still emit ONE element per row).

OUTPUT SHAPE (CRITICAL — must be a FLAT JSON ARRAY at the top level):

\`\`\`json
[
  { "formKind": "oath", "sourcePage": 1, "printedName": "Example, Avery A", "employeeId": "10000001", "paperEmploymentDate": "4-1-26", "paperDateSigned": "4-23-26", "employeeSigned": true, "officerSigned": true, "paperOfficialName": "Smith, John", "documentType": "expected", "originallyMissing": [], "notes": [] },
  { "formKind": "emergency-contact", "sourcePage": 2, "printedName": "Roe, Sam", "employeeId": null, "documentType": "expected", "originallyMissing": ["employeeId"], "notes": [] }
]
\`\`\`

Do NOT wrap records in a page object. Do NOT nest under "records" or "data" keys. The top-level value MUST be a JSON array. Each element is exactly one record.

For EVERY record:
- formKind: classify the page as "oath" (UC loyalty oath / UPAY585 / UPAY586 / oath sign-in sheet) vs "emergency-contact" (UCSD R&R Emergency Contact form) vs "unknown".
- sourcePage: the 1-indexed page number.
- printedName: the printed/handwritten employee name. ALWAYS attempt a best-guess transcription — speak the name out loud as you read it. Only set null if the field is genuinely BLANK.
- employeeId: the full Employee ID if printed on the form. UCPath IDs are 8 digits starting with "10" (e.g. "10874100"). Copy ALL digits exactly; do NOT drop the leading "10". Return null when no readable Employee ID is on the page.
- documentType: "expected" for an oath or emergency-contact form; "unknown" for blank, garbage, or non-form pages.
- originallyMissing: array of expected field names that were genuinely BLANK on the paper. Use [] when nothing was missing.
- notes: free-form observations, or [].

For oath records ALSO capture. IMPORTANT — the UC State Oath of Allegiance has
TWO DISTINCT signature lines near the bottom; do NOT confuse them:
  • "Signature of Officer or Employee" — signed by the person TAKING the oath
    (the employee themself).
  • "Signature of Authorized Official" — signed by the witness / authorized
    official who administers the oath (usually a SEPARATE person, and this line
    is often left BLANK on filed forms).
- paperEmploymentDate: the employment / first-day-of-service date if printed on the form. Null if blank.
- paperDateSigned: the "taken and subscribed before me" date (the oath signing date). Null if blank.
- employeeSigned: true if the "Signature of Officer or Employee" line has any writing/scribble; false for an empty box. This is the EMPLOYEE's own signature.
- officerSigned: true if the "Signature of Authorized Official" line is filled; false when empty. Null if the form has no such line. This is the AUTHORIZED OFFICIAL's signature — NOT the employee's.
- paperOfficialName: the printed/handwritten name on the "Signature of Authorized Official" line ONLY. Null if that line is blank. NEVER copy the value from the "Signature of Officer or Employee" line here — that is the employee, not the authorized official.

For emergency-contact records, only printedName + employeeId are needed (plus the universal fields).

Output ONLY the valid JSON array. No commentary, no markdown fences, no wrapper object.`;
}

function nonEmpty(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length === 0 ? null : t;
}

export function buildVerifyChecks(rec: VerifyPreviewRecord): VerifyCheck[] {
  const paperName = nonEmpty(rec.printedName);
  const paperEid = paperEmployeeIdForCheck(rec);
  const paperEmploymentDate = nonEmpty(rec.paperEmploymentDate);
  const paperOathDate = nonEmpty(rec.paperDateSigned);
  const paperOfficial =
    nonEmpty(rec.paperOfficialName) ?? (rec.officerSigned === true ? "signed" : null);

  const foundName = nonEmpty(rec.name);
  const foundEid = nonEmpty(rec.employeeId);
  const foundEmploymentDate = nonEmpty(rec.employmentDate);
  const foundOathDate = nonEmpty(rec.oathDate);
  const foundOfficial = nonEmpty(rec.officialSigner);
  const foundActiveStatus = nonEmpty(rec.activeStatus);

  const mk = (
    key: string,
    label: string,
    paperValue: string | null,
    foundValue: string | null,
    source: VerifyCheck["source"],
  ): VerifyCheck => {
    const onPaper = paperValue !== null;
    const status: VerifyCheck["status"] = onPaper
      ? "present"
      : foundValue !== null
        ? "found"
        : "missing";
    return { key, label, onPaper, paperValue, foundValue, source, status };
  };

  const nameCheck = mk("name", "Name", paperName, foundName, "ucpath");
  const eidCheck = mk("eid", "Employee ID", paperEid, foundEid, "ucpath");
  const activeStatusCheck = mk(
    "activeStatus",
    "Active Status",
    null,
    foundActiveStatus,
    "ucpath",
  );

  if (rec.formKind === "oath") {
    const officialSignerCheck = mk(
      "officialSigner",
      "Authorized Official Signer",
      paperOfficial,
      foundOfficial,
      "i9",
    );
    if (officialSignerCheck.status === "missing" && rec.officialSignerStatus === "unable-to-access") {
      officialSignerCheck.unavailable = true;
    }
    return [
      nameCheck,
      eidCheck,
      mk("employmentDate", "Employment Date", paperEmploymentDate, foundEmploymentDate, "crm"),
      mk("oathDate", "Oath Date", paperOathDate, foundOathDate, "crm"),
      officialSignerCheck,
      activeStatusCheck,
    ];
  }

  return [nameCheck, eidCheck, activeStatusCheck];
}

function paperEmployeeIdForCheck(rec: VerifyPreviewRecord): string | null {
  if (Object.hasOwn(rec, "paperEmployeeId")) {
    return nonEmpty(rec.paperEmployeeId);
  }
  if (rec.personLookupStatus) return null;
  return nonEmpty(rec.employeeId);
}

export function applyPersonLookupToVerifyRecord(
  rec: VerifyPreviewRecord,
  data: Record<string, string> | undefined,
): VerifyPreviewRecord {
  const emplId = nonEmpty(data?.emplId);
  if (emplId) rec.employeeId = emplId;
  const resolvedName = applyPersonLookupNameToOcrRecord(
    rec,
    data,
  );
  if (resolvedName) rec.name = resolvedName;
  else if (!nonEmpty(rec.name)) rec.name = nonEmpty(rec.printedName) ?? "";
  const activeStatus = nonEmpty(data?.activeStatus);
  if (activeStatus) rec.activeStatus = activeStatus;
  const employmentDate = nonEmpty(data?.employmentDate);
  if (employmentDate) rec.employmentDate = employmentDate;
  const oathDate = nonEmpty(data?.oathDate);
  if (oathDate) rec.oathDate = oathDate;
  return rec;
}

export type VerifyPlNameInput = {
  name: string;
  includeCrmDates: true;
  keepNonHdh: true;
  taskGroupId: string;
  parentSubject?: string;
};
export type VerifyPlEidInput = {
  emplId: string;
  name?: string;
  includeCrmDates: true;
  keepNonHdh: true;
  taskGroupId: string;
  parentSubject?: string;
};
export type VerifyPlChildInput = VerifyPlNameInput | VerifyPlEidInput;

export type VerifyPlKind = "eid" | "name";

export function buildVerifyPersonLookupInput(
  rec: Pick<VerifyPreviewRecord, "name" | "employeeId" | "printedName">,
  ctx: { taskGroupId: string; parentSubject?: string },
): { kind: VerifyPlKind; input: VerifyPlChildInput } | null {
  const name = nonEmpty(rec.name) ?? nonEmpty(rec.printedName);
  const emplId = normalizeUcpathEmployeeId(rec.employeeId);
  if (!name && !emplId) return null;
  if (emplId) {
    return {
      kind: "eid",
      input: {
        emplId,
        ...(name ? { name } : {}),
        includeCrmDates: true,
        keepNonHdh: true,
        taskGroupId: ctx.taskGroupId,
        ...(ctx.parentSubject ? { parentSubject: ctx.parentSubject } : {}),
      },
    };
  }
  return {
    kind: "name",
    input: {
      name: name!,
      includeCrmDates: true,
      keepNonHdh: true,
      taskGroupId: ctx.taskGroupId,
      ...(ctx.parentSubject ? { parentSubject: ctx.parentSubject } : {}),
    },
  };
}

export function verifyPlPatchKind(kind: VerifyPlKind): "name" | "verify-only" {
  return kind === "eid" ? "verify-only" : "name";
}

export function applyI9ToVerifyRecord(
  rec: VerifyPreviewRecord,
  data: Record<string, string> | undefined,
): VerifyPreviewRecord {
  const signerName = nonEmpty(data?.signerName);
  if (signerName) rec.officialSigner = signerName;
  const i9Status = nonEmpty(data?.i9Status);
  if (i9Status) rec.officialSignerStatus = i9Status;
  return rec;
}

export const verifyOcrFormSpec: OcrFormSpec<VerifyOcrRecord, VerifyPreviewRecord> = {
  formType: "verify",
  label: "Verify (mixed)",
  description:
    "Mixed oath + emergency-contact PDFs. Reads each form and looks up what's missing (CRM dates, active status, I-9 signer). Read-only — no UCPath writes.",

  get prompt(): string {
    return verifyOcrPrompt();
  },
  ocrRecordSchema: VerifyOcrRecordSchema,
  ocrArraySchema: VerifyOcrOutputSchema,
  schemaName: "verify-batch",

  async matchRecord({ record }): Promise<VerifyPreviewRecord> {
    const name = nonEmpty(record.printedName) ?? "";
    const rec: VerifyPreviewRecord = {
      ...record,
      formKind: record.formKind ?? "unknown",
      name,
      paperEmployeeId: normalizeUcpathEmployeeId(record.employeeId),
      employeeId: normalizeUcpathEmployeeId(record.employeeId),
      documentType: record.documentType ?? "expected",
      originallyMissing: record.originallyMissing ?? [],
      notes: record.notes ?? [],
      matchState: "extracted",
      selected: true,
      warnings: [],
      checks: [],
    };
    rec.checks = buildVerifyChecks(rec);
    return rec;
  },

  needsLookup(): LookupKind {
    return null;
  },

  applyDisambiguation({ record }): VerifyPreviewRecord {
    return record;
  },

  carryForwardKey(record): string {
    return normalizePersonNameForCompare(record.name ?? "");
  },

  applyCarryForward({ v2, v1 }): VerifyPreviewRecord {
    assertCarryForwardKindCompatible("verify", v1.formKind, v2.formKind);
    const resolved =
      v1.matchState === "resolved" && normalizeUcpathEmployeeId(v1.employeeId);
    return {
      ...v2,
      employeeId: resolved ? v1.employeeId : v2.employeeId,
      paperEmployeeId: resolved
        ? (v1.paperEmployeeId ?? v2.paperEmployeeId)
        : v2.paperEmployeeId,
      matchState: resolved ? v1.matchState : v2.matchState,
      verification: resolved ? (v1.verification ?? v2.verification) : v2.verification,
    };
  },

  isForceResearchFlag: isForceResearchFlagRecord,

  rosterMode: "optional",
  traceCode: "vf",

  async enrichRecords(input): Promise<VerifyPreviewRecord[]> {
    const { records, runId, sessionId, trackerDir, date, parentSubject, rootTracePrefix, runOptions } =
      input;
    const recs = records as unknown[];

    const enrichDaemonFlags = runOptionsToDaemonFlags(runOptions);

    const shouldAbort = (): boolean => isOcrPrepareAbortRequested(sessionId, runId);

    const { personLookupWorkflow } = await loadPersonLookup();
    const { i9LookupWorkflow } = await loadI9Lookup();

    type PersonLookupChildInput = VerifyPlChildInput;
    const plInputs: PersonLookupChildInput[] = [];
    const plItemIds: string[] = [];
    const plItemIdToIdx = new Map<string, number>();
    const plKindByItemId = new Map<string, VerifyPlKind>();

    for (let idx = 0; idx < records.length; idx++) {
      const rec = records[idx];
      const chosen = buildVerifyPersonLookupInput(rec, {
        taskGroupId: sessionId,
        ...(parentSubject ? { parentSubject } : {}),
      });
      if (!chosen) {
        const r = recs[idx] as Record<string, unknown>;
        r.matchState = "unresolved";
        const warnings = Array.isArray(r.warnings) ? (r.warnings as string[]) : [];
        warnings.push("No name extracted — cannot enrich");
        r.warnings = warnings;
        continue;
      }
      const itemId = `${ocrChildItemIdPrefix("verify")}-${runId}-r${idx}`;
      plItemIds.push(itemId);
      plItemIdToIdx.set(itemId, idx);
      plKindByItemId.set(itemId, chosen.kind);
      plInputs.push(chosen.input);
    }

    type I9ChildInput = {
      lastName: string;
      firstName: string;
      parentSubject?: string;
    };
    const i9Inputs: I9ChildInput[] = [];
    const i9ItemIds: string[] = [];
    const i9ItemIdToIdx = new Map<string, number>();

    for (let idx = 0; idx < records.length; idx++) {
      const rec = records[idx];
      if (rec.formKind !== "oath") continue;
      if (rec.officerSigned === true) continue;
      const name = nonEmpty(rec.name);
      if (!name) continue;
      let parsed: { lastName: string; first: string };
      try {
        parsed = parsePersonOrgNameInput(name);
      } catch (err) {
        log.warn(`[verify/i9] skipping record ${idx}: name parse failed for "${name}": ${String(err)}`);
        continue;
      }
      if (!parsed.lastName || !parsed.first) continue;
      const itemId = `${ocrChildItemIdPrefix("verify")}-i9-${runId}-r${idx}`;
      i9ItemIds.push(itemId);
      i9ItemIdToIdx.set(itemId, idx);
      i9Inputs.push({
        lastName: parsed.lastName,
        firstName: parsed.first,
        ...(parentSubject ? { parentSubject } : {}),
      });
    }

    const runPersonFanOut = async (): Promise<void> => {
      if (plInputs.length === 0) return;
      const processedPlItemIds = new Set<string>();
      const applyPersonLookupOutcome = (outcome: ChildOutcome): void => {
        const idx = plItemIdToIdx.get(outcome.itemId);
        if (idx === undefined) return;
        processedPlItemIds.add(outcome.itemId);
        const patchKind = verifyPlPatchKind(plKindByItemId.get(outcome.itemId) ?? "name");
        patchOcrRecordFromEidLookupOutcome(recs, idx, outcome, patchKind);
        applyPersonLookupToVerifyRecord(records[idx], outcome.data);
        records[idx].personLookupStatus = outcome.status === "done" ? "completed" : "failed";
        const traceId = nonEmpty(outcome.terminalEntry?.data?.__traceId);
        if (traceId) records[idx].personLookupTraceId = traceId;
        records[idx].checks = buildVerifyChecks(records[idx]);
        log.step({
          message: `[verify/person-lookup] record ${idx} status=${records[idx].personLookupStatus ?? "unknown"} childStatus=${outcome.status} itemId=${outcome.itemId} traceId=${records[idx].personLookupTraceId ?? ""}`,
          category: "ocr",
          occasion: outcome.status === "done" ? "completed" : "failed",
          childWorkflow: "person-lookup",
          subject: `record:${idx}`,
        });
        input.emitProgress(records);
      };

      const plWatchResult = await fanOutAndWatch<PersonLookupChildInput>({
        sessionId,
        runId,
        parentRunId: runId,
        trackerDir,
        date,
        child: personLookupWorkflow as never,
        children: plInputs.map((inp, i) => ({ input: inp, itemId: plItemIds[i] ?? "" })),
        timeoutMs:
          typeof process !== "undefined" && process.env["OCR_VERIFY_WATCH_TIMEOUT_MS"]
            ? Number(process.env["OCR_VERIFY_WATCH_TIMEOUT_MS"])
            : 30 * 60_000,
        ...(rootTracePrefix ? { rootTracePrefix } : {}),
        ...(enrichDaemonFlags.parallel ? { daemonFlags: enrichDaemonFlags } : {}),
        shouldAbort,
        onDispatched: (results) => {
          for (const result of results) {
            const idx = plItemIdToIdx.get(result.itemId);
            if (idx === undefined) continue;
            records[idx].personLookupStatus = "pending";
            records[idx].personLookupTraceId = buildTraceId({
              code: "pl",
              runId: result.runId,
              at: new Date(),
              rootPrefix: rootTracePrefix,
            });
            log.step({
              message: `[verify/person-lookup] record ${idx} status=pending itemId=${result.itemId} traceId=${records[idx].personLookupTraceId ?? ""}`,
              category: "ocr",
              occasion: "started",
              childWorkflow: "person-lookup",
              subject: `record:${idx}`,
            });
          }
          input.emitProgress(records);
        },
        onProgress: (outcome) => applyPersonLookupOutcome(outcome),
      }).catch((err: unknown): FanOutResult => {
        if (isOperatorDiscardAbortError(err)) throw err;
        if (!isChildWatchError(err) || err.kind !== "timeout") throw err;
        const timedOut = plItemIds.filter((id) => !processedPlItemIds.has(id));
        log.warn({
          message: `[verify/person-lookup] watch timed out — ${timedOut.length} of ${plItemIds.length} lookups did not settle: ${timedOut.join(", ")}`,
          category: "ocr",
          occasion: "failed",
          childWorkflow: "person-lookup",
          subject: "verify-enrichment",
        });
        return { outcomes: [], byItemId: new Map(), missingItemIds: timedOut };
      });
      const { outcomes: plOutcomes, missingItemIds: plMissing } = plWatchResult;

      for (const outcome of plOutcomes) {
        if (processedPlItemIds.has(outcome.itemId)) continue;
        applyPersonLookupOutcome(outcome);
      }

      for (const itemId of plMissing) {
        const idx = plItemIdToIdx.get(itemId);
        if (idx === undefined) continue;
        patchOcrRecordUnresolved(recs, idx, "person-lookup timed out without a result");
        records[idx].personLookupStatus = "failed";
        log.warn({
          message: `[verify/person-lookup] record ${idx} status=failed reason=timeout itemId=${itemId} traceId=${records[idx].personLookupTraceId ?? ""}`,
          category: "ocr",
          occasion: "failed",
          childWorkflow: "person-lookup",
          subject: `record:${idx}`,
        });
      }
    };

    const runI9FanOut = async (): Promise<void> => {
      if (i9Inputs.length === 0) return;
      const processedI9ItemIds = new Set<string>();
      const applyI9Outcome = (outcome: ChildOutcome): void => {
        const idx = i9ItemIdToIdx.get(outcome.itemId);
        if (idx === undefined) return;
        processedI9ItemIds.add(outcome.itemId);
        applyI9ToVerifyRecord(records[idx], outcome.data);
        const i9DataStatus = nonEmpty(outcome.data?.i9Status);
        records[idx].i9LookupStatus =
          outcome.status === "done" && i9DataStatus !== "error" ? "completed" : "failed";
        const traceId = nonEmpty(outcome.terminalEntry?.data?.__traceId);
        if (traceId) records[idx].i9LookupTraceId = traceId;
        records[idx].checks = buildVerifyChecks(records[idx]);
        log.step({
          message: `[verify/i9] record ${idx} status=${records[idx].i9LookupStatus ?? "unknown"} childStatus=${outcome.status} i9Status=${records[idx].officialSignerStatus ?? ""} itemId=${outcome.itemId} traceId=${records[idx].i9LookupTraceId ?? ""}`,
          category: "ocr",
          occasion: outcome.status === "done" ? "completed" : "failed",
          childWorkflow: "i9-lookup",
          subject: `record:${idx}`,
        });
        input.emitProgress(records);
      };

      const i9WatchResult = await fanOutAndWatch<I9ChildInput>({
        sessionId,
        runId,
        parentRunId: runId,
        trackerDir,
        date,
        child: i9LookupWorkflow as never,
        watchWorkflow: "i9-lookup",
        children: i9Inputs.map((inp, i) => ({ input: inp, itemId: i9ItemIds[i] ?? "" })),
        timeoutMs:
          typeof process !== "undefined" && process.env["OCR_VERIFY_WATCH_TIMEOUT_MS"]
            ? Number(process.env["OCR_VERIFY_WATCH_TIMEOUT_MS"])
            : 30 * 60_000,
        ...(rootTracePrefix ? { rootTracePrefix } : {}),
        ...(enrichDaemonFlags.parallel ? { daemonFlags: enrichDaemonFlags } : {}),
        shouldAbort,
        onDispatched: (results) => {
          for (const result of results) {
            const idx = i9ItemIdToIdx.get(result.itemId);
            if (idx === undefined) continue;
            records[idx].i9LookupStatus = "pending";
            records[idx].i9LookupTraceId = buildTraceId({
              code: "i9",
              runId: result.runId,
              at: new Date(),
              rootPrefix: rootTracePrefix,
            });
            log.step({
              message: `[verify/i9] record ${idx} status=pending itemId=${result.itemId} traceId=${records[idx].i9LookupTraceId ?? ""}`,
              category: "ocr",
              occasion: "started",
              childWorkflow: "i9-lookup",
              subject: `record:${idx}`,
            });
          }
          input.emitProgress(records);
        },
        onProgress: (outcome) => applyI9Outcome(outcome),
      }).catch((err: unknown): FanOutResult => {
        if (isOperatorDiscardAbortError(err)) throw err;
        if (!isChildWatchError(err) || err.kind !== "timeout") throw err;
        const timedOut = i9ItemIds.filter((id) => !processedI9ItemIds.has(id));
        log.warn({
          message: `[verify/i9] watch timed out — ${timedOut.length} of ${i9ItemIds.length} lookups did not settle: ${timedOut.join(", ")}`,
          category: "ocr",
          occasion: "failed",
          childWorkflow: "i9-lookup",
          subject: "verify-enrichment",
        });
        return { outcomes: [], byItemId: new Map(), missingItemIds: timedOut };
      });
      const { outcomes: i9Outcomes, missingItemIds: i9Missing } = i9WatchResult;

      for (const outcome of i9Outcomes) {
        if (processedI9ItemIds.has(outcome.itemId)) continue;
        applyI9Outcome(outcome);
      }

      for (const itemId of i9Missing) {
        const idx = i9ItemIdToIdx.get(itemId);
        if (idx === undefined) continue;
        records[idx].i9LookupStatus = "failed";
        log.warn({
          message: `[verify/i9] record ${idx} status=failed reason=timeout itemId=${itemId} traceId=${records[idx].i9LookupTraceId ?? ""}`,
          category: "ocr",
          occasion: "failed",
          childWorkflow: "i9-lookup",
          subject: `record:${idx}`,
        });
      }
    };

    const settled = await Promise.allSettled([runPersonFanOut(), runI9FanOut()]);
    const firstRejection = settled.find(
      (s): s is PromiseRejectedResult => s.status === "rejected",
    );
    if (firstRejection) throw firstRejection.reason;

    input.emitProgress(records);

    for (let idx = 0; idx < records.length; idx++) {
      const rec = records[idx];
      rec.checks = buildVerifyChecks(rec);
      rec.matchState = normalizeUcpathEmployeeId(rec.employeeId) ? "resolved" : "unresolved";
    }

    const personCompleted = records.filter((rec) => rec.personLookupStatus === "completed").length;
    const personFailed = records.filter((rec) => rec.personLookupStatus === "failed").length;
    const i9Completed = records.filter((rec) => rec.i9LookupStatus === "completed").length;
    const i9Failed = records.filter((rec) => rec.i9LookupStatus === "failed").length;
    log.success({
      message: `[verify/enrich] complete records=${records.length} personCompleted=${personCompleted} personFailed=${personFailed} i9Completed=${i9Completed} i9Failed=${i9Failed}`,
      category: "ocr",
      occasion: "completed",
      subject: "verify-enrichment",
    });

    return records;
  },
};

import { z } from "zod/v4";
import { log } from "@hr-automation/tracker/log";
import { normalizeUcpathEmployeeId } from "@hr-automation/domain/identity/eid";
import {
  matchAgainstRoster,
  compareUsAddresses,
  normalizeEid,
  evaluateRosterIdentityTrust,
  shouldSkipPersonLookupForRosterTrust,
  inferEmergencyContactSameAddress,
} from "@hr-automation/services/matching";
import type { NameSimilarityTier } from "@hr-automation/domain/matching/match";
import { normalizePersonNameForCompare } from "@hr-automation/domain/identity/person-name";
import { resolveOcrPersonDisplayName } from "@hr-automation/domain/identity/ocr-person-name";
import type { OcrFormSpec, LookupKind } from "@hr-automation/contracts/ocr/form";
import type { EmergencyContactRecord } from "../definitions/emergency-contact/schema.js";
import {
  DocumentTypeSchema,
  MatchStateSchema,
  VerificationSchema,
  applyDisambiguationStd,
  assertCarryForwardKindCompatible,
  isForceResearchFlagRecord,
  ocrChildItemIdPrefix,
} from "@hr-automation/contracts/ocr/review";

const PermissiveAddressOcrSchema = z.object({
  street: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
  zip: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
});

const TolerantAddressOcrSchema = z.preprocess(
  (v) => (typeof v === "string" ? { street: v } : v),
  PermissiveAddressOcrSchema,
);

const PermissiveEmergencyContactOcrSchema = z
  .object({
    name: z.string().nullable().optional(),
    relationship: z.string().nullable().optional(),
    primary: z.boolean().default(true),
    sameAddressAsEmployee: z.boolean().optional(),
    address: TolerantAddressOcrSchema.nullable().optional(),
    cellPhone: z.string().nullable().optional(),
    homePhone: z.string().nullable().optional(),
    workPhone: z.string().nullable().optional(),
  })
  .transform((c) => {
    const hasAddress = c.address != null && c.address.street != null && c.address.street.trim().length > 0;
    const sameAddress = c.sameAddressAsEmployee ?? !hasAddress;
    return {
      ...c,
      sameAddressAsEmployee: sameAddress,
      address: sameAddress ? null : c.address,
    };
  });

const PermissiveEmployeeSchema = z.object({
  name: z.string().nullable().optional(),
  firstName: z.string().nullable().optional(),
  lastName: z.string().nullable().optional(),
  employeeId: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v ?? "").trim()),
  pid: z.string().nullable().optional(),
  jobTitle: z.string().nullable().optional(),
  workLocation: z.string().nullable().optional(),
  supervisor: z.string().nullable().optional(),
  workEmail: z.string().nullable().optional(),
  personalEmail: z.string().nullable().optional(),
  homeAddress: TolerantAddressOcrSchema.nullable().optional(),
  homePhone: z.string().nullable().optional(),
  cellPhone: z.string().nullable().optional(),
});

const EC_FORM_KINDS = ["oath", "emergency-contact", "unknown"] as const;

const EcFormKindSchema = z.preprocess((v) => {
  if (typeof v === "string" && (EC_FORM_KINDS as readonly string[]).includes(v)) return v;
  if (v !== undefined) {
    log.warn(
      `[emergency-contact] unrecognized formKind ${JSON.stringify(v)} — coercing to "emergency-contact" so the record still surfaces for review`,
    );
  }
  return "emergency-contact";
}, z.enum(EC_FORM_KINDS));

const PermissiveRecordFieldsSchema = z.object({
  formKind: EcFormKindSchema,
  sourcePage: z.number().int().positive(),
  employee: z.preprocess((v) => v ?? {}, PermissiveEmployeeSchema),
  emergencyContact: z.preprocess((v) => v ?? {}, PermissiveEmergencyContactOcrSchema),
  notes: z.array(z.string()).default([]),
  documentType: DocumentTypeSchema,
  originallyMissing: z.array(z.string()).default([]),
});

export const PermissiveRecordSchema = PermissiveRecordFieldsSchema.transform((rec) =>
  applyEmergencyContactAddressInference(rec),
);
export type PermissiveRecord = z.infer<typeof PermissiveRecordSchema>;

function applyEmergencyContactAddressInference<T extends {
  employee: { homeAddress?: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null; country?: string | null } | null };
  emergencyContact: {
    sameAddressAsEmployee: boolean;
    address?: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null; country?: string | null } | null;
  };
}>(rec: T): T {
  const inferred = inferEmergencyContactSameAddress(
    rec.employee.homeAddress,
    rec.emergencyContact,
  );
  if (
    inferred.sameAddressAsEmployee === rec.emergencyContact.sameAddressAsEmployee
    && inferred.address === rec.emergencyContact.address
  ) {
    return rec;
  }
  return {
    ...rec,
    emergencyContact: {
      ...rec.emergencyContact,
      sameAddressAsEmployee: inferred.sameAddressAsEmployee,
      address: inferred.address ?? rec.emergencyContact.address,
    },
  };
}

export const OcrOutputSchema = z.array(PermissiveRecordSchema);
export type OcrOutput = z.infer<typeof OcrOutputSchema>;

export const PreviewRecordSchema = PermissiveRecordFieldsSchema.extend({
  matchState: MatchStateSchema,
  matchSource: z.enum(["form", "roster", "eid-lookup", "llm"]).optional(),
  matchConfidence: z.number().min(0).max(1).optional(),
  rosterCandidates: z
    .array(z.object({ eid: z.string(), name: z.string(), score: z.number() }))
    .optional(),
  addressMatch: z.enum(["match", "differ", "missing"]).optional(),
  rosterNameTrust: z.enum(["same", "similar"]).optional(),
  documentType: DocumentTypeSchema,
  originallyMissing: z.array(z.string()).default([]),
  verification: VerificationSchema.optional(),
  selected: z.boolean(),
  warnings: z.array(z.string()),
  forceResearch: z.boolean().optional(),
}).transform((rec) => applyEmergencyContactAddressInference(rec));
export type PreviewRecord = z.infer<typeof PreviewRecordSchema>;

function emergencyContactOcrPrompt(): string {
  return `You are an OCR system. Extract structured data from the attached PDF.

The PDF is a stack of UCSD R&R Emergency Contact Information forms. BEFORE extracting fields, classify each page:
- "emergency-contact" — UCSD R&R Emergency Contact Information form
- "oath"              — UC loyalty oath / patent acknowledgment form (UPAY585, UPAY586, or a multi-row sign-in sheet)
- "unknown"           — blank, irrelevant, or does not match any of the above

For each page produce one record with:
- formKind: classify as "emergency-contact", "oath", or "unknown". Set "oath" if the page is a UC loyalty oath form, "unknown" for blank/irrelevant pages. Leave EC-specific fields (employee, emergencyContact) null for non-EC pages.

For each page also:
1. Classify document type: "expected" if any recognized form (EC or oath); "unknown" for blank/irrelevant pages.
2. After extracting fields, list which expected EC fields were BLANK or ILLEGIBLE on the paper (for non-EC pages use []).
   The expected EC fields: employee.name, employee.employeeId, employee.homeAddress, employee.cellPhone/homePhone, emergencyContact.name, emergencyContact.relationship, emergencyContact.address, emergencyContact.cellPhone/homePhone/workPhone (any one phone field suffices per person).

OUTPUT SHAPE (CRITICAL — must be a FLAT JSON ARRAY at the top level):

\`\`\`json
[
  {
    "formKind": "emergency-contact",
    "sourcePage": 1,
    "employee": {
      "name": "Example, Avery",
      "employeeId": "10000089",
      "homeAddress": { "street": "123 Main St", "city": "La Jolla", "state": "CA", "zip": "92093", "country": "US" },
      "cellPhone": "(858) 555-0100"
    },
    "emergencyContact": {
      "name": "Doe, John",
      "relationship": "Spouse",
      "address": { "street": "456 Oak Ave", "city": "San Diego", "state": "CA", "zip": "92101", "country": "US" },
      "cellPhone": "(858) 555-0101"
    },
    "documentType": "expected",
    "originallyMissing": [],
    "notes": []
  }
]
\`\`\`

Do NOT wrap records in a page object. Do NOT nest under "records" or "data" keys. The top-level value MUST be a JSON array. Each element is exactly one record (one per page).

Field-level rules — extract EVERY filled field on emergency-contact pages:
- Employee section: name, employeeId, pid, jobTitle, workLocation, supervisor, workEmail, personalEmail, homeAddress (street/city/state/zip/country), homePhone, cellPhone.
- Emergency section: name, relationship, address (street/city/state/zip/country), cellPhone, homePhone, workPhone.
- One record per page. For handwritten text, transcribe your best reading; if genuinely illegible set null and add to originallyMissing.

Employee ID (CRITICAL — digit accuracy):
- UCPath Employee IDs are exactly 8 digits starting with "10" (e.g. "10000089", "10000002").
- Read the Employee ID# box digit-by-digit. Do NOT transpose adjacent digits — especially 8↔9 and 3↔8 (example misreads: "10000099" when the form says "10000089"; "10000088" when the form says "10000038").
- Copy ALL digits exactly. Ignore stray marks or crossed-out characters in the box; read the final intended digits.
- Return null ONLY when the Employee ID field is genuinely blank on the paper.

Names:
- Transcribe names exactly as written — read letter-by-letter. Do not drop or swap letters (e.g. "Sharaf" not "Shaaf"; "Cecillia" not "Cecilia").
- If only a first name is written for the emergency contact, return it and add a note; do not invent a last name.

Addresses:
- Employee home address: US format — street/city/state(2-letter)/zip in separate fields; omit country or set "US".
- Include unit/mailstop prefixes in street (e.g. "0918, 3939 Miramar Street", "H309", "Apt 5328", "Unit 3221", "30163" mailstop on Gilman Dr).
- Multi-line handwritten addresses: merge into structured street/city/state/zip when the city and state are present.
- If the paper shows "City ST" with no ZIP, leave zip null and list the zip field in originallyMissing.
- Emergency contact address may be US or FOREIGN (e.g. "Hefei, Anhui, China"). Extract the FULL address when it differs from the employee's home address.
- For foreign addresses: put street/city/province/postal in their fields when separable; ALWAYS set country to a 2-letter ISO code when obvious (CN, GB, KR, IN, MX, …) or the full country name when not (e.g. "China"). US addresses may omit country or use "US".
- For a foreign one-line address with no separable parts, put the entire line in street and set country from the trailing country name when present (city/state/zip may be null — geocoding fills them downstream).
- NEVER skip the emergency contact address because it looks similar to the employee's address — always extract what is written in the Emergency Contact's Address field.
- If the contact "address" field contains an EMAIL instead of a street address, put "Contact address field contains email: <value>" in notes[], leave address null, and list emergencyContact.address in originallyMissing.

Same address as employee:
- Omit sameAddressAsEmployee from your JSON (it is computed downstream).
- Do NOT treat a blank contact address as "same as employee" in your extraction — return null for address and list emergencyContact.address in originallyMissing when the field is blank.
- When the contact address field has ANY writing (street, city, email, etc.), extract it fully.

Phone numbers:
- Extract ALL filled phone fields for BOTH employee and emergency contact.
- US → "(XXX) XXX-XXXX" when digits are clear. Read area codes carefully, including handwritten corrections or notes near the field.
- International (e.g. +86 China): preserve the FULL country code and EVERY digit — never truncate. Format as "+CC …" with spaces between digit groups.

Do not invent data. If a field is blank on the paper, return null and list in originallyMissing.
Output ONLY valid JSON matching the schema. No commentary.`;
}

const ROSTER_AUTO_ACCEPT = 0.85;

function trustedRosterMatchFields(tier: NameSimilarityTier): Pick<
  PreviewRecord,
  "rosterNameTrust" | "warnings"
> {
  return {
    rosterNameTrust: tier === "same" ? "same" : "similar",
    warnings:
      tier === "similar"
        ? ["Roster EID + name — skipping person lookup"]
        : [],
  };
}

function rosterBackedTrustTier(
  ocrName: string,
  tier: NameSimilarityTier | undefined,
): NameSimilarityTier {
  if (!ocrName.trim()) return "same";
  if (tier && shouldSkipPersonLookupForRosterTrust(tier)) return tier;
  return "similar";
}

function rosterIdentityWarnings(
  ocrName: string,
  rosterName: string,
  eid: string,
): string[] {
  const ocrNameTrim = ocrName.trim();
  const rosterNameTrim = rosterName.trim();
  if (!ocrNameTrim && rosterNameTrim) {
    return ["Employee name taken from roster — not read on form"];
  }
  if (ocrNameTrim && rosterNameTrim && ocrNameTrim !== rosterNameTrim) {
    return [`Roster identity used for EID ${eid} — OCR name "${ocrNameTrim}" vs roster "${rosterNameTrim}"`];
  }
  return [];
}

export const emergencyContactOcrFormSpec: OcrFormSpec<
  PermissiveRecord,
  PreviewRecord,
  EmergencyContactRecord
> = {
  formType: "emergency-contact",
  label: "Emergency contact",
  description: "UCSD R&R Emergency Contact forms. Approves into the emergency-contact daemon.",

  prompt: "",
  ocrRecordSchema: PermissiveRecordSchema,
  ocrArraySchema: OcrOutputSchema,
  schemaName: "emergency-contact-batch",

  async matchRecord({ record, roster }): Promise<PreviewRecord> {
    const inferredRecord = applyEmergencyContactAddressInference(record);
    const ocrName = inferredRecord.employee.name ?? "";
    const addressWarnings: string[] = [];
    if (
      inferredRecord.emergencyContact.sameAddressAsEmployee
      && inferredRecord.originallyMissing.includes("emergencyContact.address")
    ) {
      addressWarnings.push(
        "Contact address was illegible on the paper — verify same-address checkbox",
      );
    }

    const formEid = normalizeUcpathEmployeeId(normalizeEid(inferredRecord.employee.employeeId));
    if (formEid) {
      const trust = evaluateRosterIdentityTrust(ocrName, formEid, roster);
      if (trust) {
        const rosterRow = trust.row;
        const rosterName = rosterRow.name?.trim() ?? "";
        const addressMatch =
          rosterRow.street
            ? compareUsAddresses(
                inferredRecord.employee.homeAddress,
                {
                  street: rosterRow.street,
                  city: rosterRow.city,
                  state: rosterRow.state,
                  zip: rosterRow.zip,
                },
              )
            : undefined;
        const trustTier = rosterBackedTrustTier(ocrName, trust.tier);
        const trusted = trustedRosterMatchFields(trustTier);
        const displayName = ocrName.trim() || rosterName || inferredRecord.employee.name;
        const { warnings: trustWarnings, ...trustedFields } = trusted;
        return {
          ...inferredRecord,
          employee: {
            ...inferredRecord.employee,
            employeeId: formEid,
            name: displayName,
          },
          matchState: "matched",
          matchSource: "form",
          matchConfidence: trustTier === "same" ? 1.0 : 0.9,
          addressMatch,
          documentType: inferredRecord.documentType ?? "expected",
          originallyMissing: [],
          selected: true,
          ...trustedFields,
          warnings: [
            ...addressWarnings,
            ...rosterIdentityWarnings(ocrName, rosterName, formEid),
            ...trustWarnings,
          ],
        };
      }
      return {
        ...inferredRecord,
        employee: { ...inferredRecord.employee, employeeId: formEid },
        matchState: "lookup-pending",
        matchSource: "form",
        documentType: inferredRecord.documentType ?? "expected",
        originallyMissing: [],
        selected: true,
        warnings: [
          ...addressWarnings,
          `EID ${formEid} extracted from form but not in roster — verifying`,
        ],
      };
    }

    const result = matchAgainstRoster(roster, inferredRecord.employee.name ?? "");
    if (
      result.candidates.length === 1 &&
      result.candidates[0].eid &&
      result.candidates[0].score >= ROSTER_AUTO_ACCEPT
    ) {
      const top = result.candidates[0];
      const rosterRow = roster.find((r) => r.eid === top.eid);
      const nameTier = rosterRow
        ? evaluateRosterIdentityTrust(ocrName, top.eid, roster)?.tier
        : undefined;
      const addressMatch =
        rosterRow && rosterRow.street
          ? compareUsAddresses(
              inferredRecord.employee.homeAddress,
              { street: rosterRow.street, city: rosterRow.city, state: rosterRow.state, zip: rosterRow.zip },
            )
          : undefined;
      const trustTier = rosterBackedTrustTier(ocrName, nameTier);
      const trusted = trustedRosterMatchFields(trustTier);
      const scoreWarnings =
        top.score < 1.0
          ? [`Single roster candidate "${top.name}" accepted (score ${top.score.toFixed(2)})`]
          : [];
      const { warnings: trustWarnings, ...trustedFields } = trusted;
      return {
        ...inferredRecord,
        employee: { ...inferredRecord.employee, employeeId: top.eid, name: ocrName.trim() || top.name },
        matchState: "matched",
        matchSource: "roster",
        matchConfidence: top.score,
        rosterCandidates: result.candidates.slice(0, 3),
        addressMatch,
        documentType: inferredRecord.documentType ?? "expected",
        originallyMissing: [],
        selected: true,
        ...trustedFields,
        warnings: [
          ...addressWarnings,
          ...rosterIdentityWarnings(ocrName, top.name, top.eid),
          ...trustWarnings,
          ...scoreWarnings,
        ],
      };
    }
    return {
      ...inferredRecord,
      employee: { ...inferredRecord.employee, employeeId: "" },
      matchState: "lookup-pending",
      rosterCandidates: result.candidates.slice(0, 3),
      documentType: inferredRecord.documentType ?? "expected",
      originallyMissing: [],
      selected: true,
      warnings: [
        ...addressWarnings,
        ...(result.candidates.length > 0
          ? [`${result.candidates.length} roster candidates need LLM disambiguation`]
          : [`No roster match above ${ROSTER_AUTO_ACCEPT} — falling back to eid-lookup`]),
      ],
    };
  },

  applyDisambiguation({ record, result }): PreviewRecord {
    return applyDisambiguationStd({
      record,
      result,
      writeEid: (r, eid) => ({ ...r, employee: { ...r.employee, employeeId: eid } }),
      noMatch: {
        matchSource: "llm",
        warning: "LLM disambiguation: no roster candidate matched — falling back to eid-lookup by name",
      },
    });
  },

  needsLookup(record): LookupKind {
    if (record.verification) return null;
    if (record.rosterNameTrust === "same" || record.rosterNameTrust === "similar") return null;
    if (record.matchState === "matched") {
      const eid = normalizeUcpathEmployeeId(record.employee.employeeId);
      if (!eid) return null;
      if (record.matchSource === "form" || record.matchSource === "roster") return null;
      if (
        record.matchSource === "llm" &&
        record.rosterCandidates?.some((candidate) => candidate.eid === eid)
      ) {
        return null;
      }
      return "verify";
    }
    if (record.matchState === "lookup-pending") {
      return "name";
    }
    return null;
  },

  carryForwardKey(record): string {
    return normalizePersonNameForCompare(record.employee.name);
  },

  applyCarryForward({ v2, v1 }): PreviewRecord {
    assertCarryForwardKindCompatible("emergency-contact", v1.formKind, v2.formKind);
    return {
      ...v2,
      employee: {
        ...v2.employee,
        employeeId: v1.employee.employeeId || v2.employee.employeeId,
      },
      matchState: v1.matchState !== "lookup-pending" && v1.matchState !== "lookup-running"
        ? v1.matchState
        : v2.matchState,
      matchSource: v1.matchSource ?? v2.matchSource,
      matchConfidence: v1.matchConfidence ?? v2.matchConfidence,
      verification: v1.verification ?? v2.verification,
      addressMatch: v1.addressMatch ?? v2.addressMatch,
      selected: v1.selected,
    };
  },

  isForceResearchFlag: isForceResearchFlagRecord,

  approveTo: {
    workflow: "emergency-contact",
    deriveInput(record): EmergencyContactRecord {
      const employeeName = resolveOcrPersonDisplayName({
        firstName: record.employee.firstName,
        lastName: record.employee.lastName,
        fullName: record.employee.name,
      });
      return {
        sourcePage: record.sourcePage,
        employee: {
          ...record.employee,
          name: employeeName || record.employee.name,
          employeeId: record.employee.employeeId,
        },
        emergencyContact: record.emergencyContact,
        notes: record.notes ?? [],
      } as EmergencyContactRecord;
    },
    deriveItemId(_record, parentRunId, index): string {
      return `${ocrChildItemIdPrefix("emergency-contact")}-${parentRunId}-r${index}`;
    },
    canFanOut(record): boolean {
      const kind = record.formKind as string | undefined;
      if (kind === "oath" || kind === "unknown") return false;
      const emplId = normalizeUcpathEmployeeId(record.employee?.employeeId ?? "");
      return /^\d{5,}$/.test(emplId);
    },
  },

  rosterMode: "required",

  placeholderFields(): Record<string, unknown> {
    return {
      employee: { name: "", employeeId: "" },
      emergencyContact: {
        name: "",
        relationship: "",
        primary: true,
        sameAddressAsEmployee: true,
        address: null,
      },
    };
  },

};
Object.defineProperty(emergencyContactOcrFormSpec, "prompt", {
  enumerable: false,
  configurable: true,
  get: emergencyContactOcrPrompt,
});

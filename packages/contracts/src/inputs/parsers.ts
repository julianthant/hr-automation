import { NUMERIC_EID } from "@hr-automation/domain/identity/eid";
import { parsePersonLookupMatchLine } from "./person-lookup.js";
import { WorkStudyInputSchema } from "./work-study.js";
import {
  SalaryCostTransferInputSchema,
  salaryCostTransferItemId,
} from "./salary-cost-transfer.js";

export interface InputRunParseOk {
  ok: true;
  inputs: Array<Record<string, unknown>>;
}
export interface InputRunParseErr {
  ok: false;
  error: string;
}
export type InputRunParseResult = InputRunParseOk | InputRunParseErr;

export function parseCommaSeparated(
  fieldName: string,
  validate?: { regex: RegExp; message: string },
) {
  return (raw: string): InputRunParseResult => {
    const pieces = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (pieces.length === 0) {
      return { ok: false, error: `Enter at least one ${fieldName}` };
    }
    if (validate) {
      for (const v of pieces) {
        if (!validate.regex.test(v)) {
          return { ok: false, error: `${validate.message}: "${v}"` };
        }
      }
    }
    return {
      ok: true,
      inputs: pieces.map((value) => ({ [fieldName]: value })),
    };
  };
}

export function parsePersonLookupInputs(raw: string): InputRunParseResult {
  const pieces = raw
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  if (pieces.length === 0) {
    return { ok: false, error: "Enter at least one EID or name" };
  }
  return {
    ok: true,
    inputs: pieces.map((value) => {
      if (NUMERIC_EID.test(value)) return { emplId: value };
      return { name: value };
    }),
  };
}

export function parsePersonLookupMatchInputs(raw: string): InputRunParseResult {
  const pieces = raw
    .split(";")
    .map((value) => value.trim())
    .filter(Boolean);
  if (pieces.length === 0) {
    return { ok: false, error: "Enter at least one person to match" };
  }

  const inputs: Array<Record<string, unknown>> = [];
  for (const value of pieces) {
    try {
      inputs.push(parsePersonLookupMatchLine(value));
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return { ok: true, inputs };
}

export function parseProcessEidSheet(raw: string): InputRunParseResult {
  const value = raw.replace(/\s+/g, " ").trim();
  if (!value) {
    return {
      ok: false,
      error: "Enter a roster worksheet label, or the full path to a roster .xlsx/.csv",
    };
  }
  const looksLikePath = value.includes("/") || /\.(?:csv|xlsx)$/i.test(value);
  if (!looksLikePath) {
    return { ok: true, inputs: [{ source: "roster-sheet", sheet: value }] };
  }
  if (!/\.(?:csv|xlsx)$/i.test(value)) {
    return { ok: false, error: "A roster path must end in .csv or .xlsx" };
  }
  return { ok: true, inputs: [{ source: "roster-sheet", rosterPath: value }] };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseCrmDocDownloadInputs(raw: string): InputRunParseResult {
  const pieces = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (pieces.length === 0) {
    return { ok: false, error: "Enter at least one EID or email" };
  }
  const inputs: Array<Record<string, unknown>> = [];
  for (const value of pieces) {
    if (NUMERIC_EID.test(value)) {
      inputs.push({ emplId: value });
    } else if (EMAIL_RE.test(value)) {
      inputs.push({ email: value });
    } else {
      return {
        ok: false,
        error: `Expected an EID (5+ digits) or email: "${value}"`,
      };
    }
  }
  return { ok: true, inputs };
}

export function parseWorkStudyInputs(raw: string): InputRunParseResult {
  const records = raw.split(",").map((record) => record.trim()).filter(Boolean);
  if (records.length === 0) {
    return { ok: false, error: "Enter at least one EID and effective date" };
  }

  const inputs: InputRunParseOk["inputs"] = [];
  for (const record of records) {
    const match = /^(\S+)\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(record);
    const [, emplId, month, day, year] = match ?? [];
    if (!emplId || !month || !day || !year) {
      return { ok: false, error: `Expected EID MM/DD/YYYY, got "${record}"` };
    }

    const result = WorkStudyInputSchema.safeParse({
      emplId,
      effectiveDate: [month.padStart(2, "0"), day.padStart(2, "0"), year].join("/"),
    });
    if (!result.success) {
      const message = result.error.issues.map((issue) => issue.message).join(", ");
      return { ok: false, error: `${message} for "${record}"` };
    }
    inputs.push(result.data);
  }

  return { ok: true, inputs };
}

export const parseOnboardingEmails = parseCommaSeparated("email", {
  regex: EMAIL_RE,
  message: "Must be a valid email address",
});

export function parseSalaryCostTransferInputs(raw: string): InputRunParseResult {
  const inputs: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const line of raw.split(/[,;\n]+/).map((entry) => entry.trim()).filter(Boolean)) {
    const [emplId, effectiveDate, positionNumber, ...extra] = line.split(/\s+/);
    if (extra.length || !positionNumber) {
      return { ok: false, error: `Expected EID MM/DD/YYYY POSITION NUMBER: "${line}"` };
    }
    const parsed = SalaryCostTransferInputSchema.safeParse({ emplId, effectiveDate, positionNumber });
    if (!parsed.success) {
      return { ok: false, error: `${parsed.error.issues[0]?.message ?? "Invalid Salary Cost Transfer input"}: "${line}"` };
    }
    const key = salaryCostTransferItemId(parsed.data);
    if (seen.has(key)) return { ok: false, error: `Duplicate Salary Cost Transfer input: "${line}"` };
    seen.add(key);
    inputs.push(parsed.data);
  }
  if (!inputs.length) return { ok: false, error: "Enter EID MM/DD/YYYY POSITION NUMBER" };
  return { ok: true, inputs };
}

export const parseEmployeeIds = parseCommaSeparated("emplId", {
  regex: NUMERIC_EID,
  message: "EID must be numeric (5+ digits)",
});

export function parseCompUpdate(raw: string): InputRunParseResult {
  const emplId = raw.trim();
  if (!NUMERIC_EID.test(emplId)) return { ok: false, error: "Enter one numeric Empl ID (5+ digits)" };
  return { ok: true, inputs: [{ emplId }] };
}

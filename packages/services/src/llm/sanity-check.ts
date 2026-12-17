import { z } from "zod/v4";
import { log } from "@hr-automation/tracker/log";
import { completeJson } from "./complete.js";
import type { CompleteOptions } from "./complete.js";

export interface SanityIssue {
  field: string;
  severity: "error" | "warning";
  message: string;
  source: "rule" | "llm";
}

export type CheckableRecord = Record<string, string | null | undefined>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkEmail(field: string, value: string | null | undefined): SanityIssue | null {
  if (!value || !value.trim()) return null;
  if (!EMAIL_RE.test(value.trim())) {
    return { field, severity: "error", message: `"${value}" is not a valid email address`, source: "rule" };
  }
  return null;
}

export function checkDob(field: string, value: string | null | undefined): SanityIssue | null {
  if (!value || !value.trim()) return null;
  const ms = Date.parse(value.trim());
  if (Number.isNaN(ms)) {
    return { field, severity: "error", message: `"${value}" is not a parseable date`, source: "rule" };
  }
  const year = new Date(ms).getUTCFullYear();
  if (year < 1900) {
    return { field, severity: "warning", message: `DOB year ${year} looks too old — check the transcription`, source: "rule" };
  }
  if (year > 2025) {
    return { field, severity: "warning", message: `DOB year ${year} is in the future — check the transcription`, source: "rule" };
  }
  return null;
}

export function checkEid(field: string, value: string | null | undefined): SanityIssue | null {
  if (!value || !value.trim()) return null;
  if (!/^\d{5,}$/.test(value.trim())) {
    return { field, severity: "warning", message: `EID "${value}" is not 5+ digits — check the transcription`, source: "rule" };
  }
  return null;
}

export function checkRequired(field: string, value: string | null | undefined): SanityIssue | null {
  if (!value || !value.trim()) {
    return { field, severity: "error", message: `${field} is required but blank`, source: "rule" };
  }
  return null;
}

export interface RuleSpec {
  email?: string[];
  dob?: string[];
  eid?: string[];
  required?: string[];
}

export function runRuleChecks(record: CheckableRecord, spec: RuleSpec): SanityIssue[] {
  const issues: SanityIssue[] = [];
  for (const f of spec.required ?? []) {
    const i = checkRequired(f, record[f]);
    if (i) issues.push(i);
  }
  for (const f of spec.email ?? []) {
    const i = checkEmail(f, record[f]);
    if (i) issues.push(i);
  }
  for (const f of spec.dob ?? []) {
    const i = checkDob(f, record[f]);
    if (i) issues.push(i);
  }
  for (const f of spec.eid ?? []) {
    const i = checkEid(f, record[f]);
    if (i) issues.push(i);
  }
  return issues;
}

const LlmIssuesSchema = z.object({
  issues: z.array(
    z.object({
      field: z.string(),
      severity: z.enum(["error", "warning"]),
      message: z.string().min(1),
    }),
  ),
});

export async function llmCrossFieldCheck(
  record: CheckableRecord,
  opts: Pick<CompleteOptions, "cacheDir" | "pool" | "maxWaitMs"> & { workflow?: string } = {},
): Promise<SanityIssue[]> {
  const populated = Object.entries(record).filter(([, v]) => v != null && String(v).trim());
  if (populated.length === 0) return [];
  const recordJson = JSON.stringify(Object.fromEntries(populated), null, 0);

  const result = await completeJson({
    prompt: `You are the pre-submit sanity check for an HR record about to be written to UCPath.${opts.workflow ? ` Workflow: ${opts.workflow}.` : ""}
Flag ONLY things that look wrong: a value likely mistyped or OCR-garbled, two fields that contradict each other, an out-of-range value, or an obviously-swapped field. Do NOT flag correct data, and do NOT invent problems.

Record:
${recordJson}

Respond with ONLY JSON: {"issues":[{"field":"<field>","severity":"error|warning","message":"<one sentence>"}]}. Empty array if everything looks plausible.`,
    schema: LlmIssuesSchema,
    cacheDir: opts.cacheDir,
    pool: opts.pool,
    maxWaitMs: opts.maxWaitMs,
    logTag: "sanity",
    estTokens: 1200,
  });
  if (!result) return [];
  return result.issues.map((i) => ({ ...i, source: "llm" as const }));
}

export interface SanityCheckOptions extends Pick<CompleteOptions, "cacheDir" | "pool" | "maxWaitMs"> {
  rules?: RuleSpec;
  useLlm?: boolean;
  workflow?: string;
}

export async function sanityCheckRecord(
  record: CheckableRecord,
  opts: SanityCheckOptions = {},
): Promise<SanityIssue[]> {
  const issues = runRuleChecks(record, opts.rules ?? {});
  if (opts.useLlm === false) return issues;
  try {
    const llm = await llmCrossFieldCheck(record, opts);
    issues.push(...llm);
  } catch (err) {
    log.warn(`[sanity] LLM cross-field check failed (kept rule issues): ${err instanceof Error ? err.message : String(err)}`);
  }
  return issues;
}

export function inferRuleSpec(record: CheckableRecord): RuleSpec {
  const email: string[] = [];
  const dob: string[] = [];
  const eid: string[] = [];
  for (const key of Object.keys(record)) {
    const k = key.toLowerCase();
    if (k.includes("email")) email.push(key);
    else if (k.includes("dob") || k.includes("dateofbirth") || k.includes("birth")) dob.push(key);
    else if (k === "eid" || k.includes("employeeid") || k.includes("emplid")) eid.push(key);
  }
  return { email, dob, eid };
}

export function hasBlockingIssue(issues: SanityIssue[]): boolean {
  return issues.some((i) => i.severity === "error");
}

export function summarizeSanityIssues(issues: SanityIssue[]): string | null {
  if (issues.length === 0) return null;
  const parts = issues.map((i) => `${i.severity === "error" ? "✗" : "⚠"} ${i.field}: ${i.message}`);
  return `Sanity check: ${parts.join(" | ")}`;
}

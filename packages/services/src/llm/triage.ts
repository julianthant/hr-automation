import { z } from "zod/v4";
import { completeJson } from "./complete.js";
import type { CompleteOptions } from "./complete.js";

export const TRIAGE_CATEGORIES = [
  "selector-drift",
  "auth-session",
  "network",
  "data-validation",
  "permission",
  "system-outage",
  "timeout",
  "browser",
  "unknown",
] as const;
export type TriageCategory = (typeof TRIAGE_CATEGORIES)[number];

const TriageSchema = z.object({
  category: z.enum(TRIAGE_CATEGORIES),
  cause: z.string().min(1),
  suggestedRecovery: z.string().min(1),
  retriable: z.boolean(),
  confidence: z.number().min(0).max(1),
});
export type TriageResult = z.infer<typeof TriageSchema>;

export interface TriageInput {
  rawError: string;
  workflow?: string;
  step?: string;
  systemId?: string;
}

const CATEGORY_HINT = [
  "selector-drift: an element/locator wasn't found or the page layout changed",
  "auth-session: login/session expired, redirected to SSO, or unauthorized",
  "network: DNS, connection refused, or the host was unreachable",
  "data-validation: the target system rejected a value (bad date, missing field, business rule)",
  "permission: the operator lacks access to the record/action",
  "system-outage: the target system returned a 5xx / maintenance page",
  "timeout: an action or navigation timed out with no clearer cause",
  "browser: the browser/page/tab crashed or was closed",
  "unknown: none of the above fit",
].join("\n");

export async function triageFailure(
  input: TriageInput,
  opts: Pick<CompleteOptions, "cacheDir" | "pool" | "maxWaitMs"> = {},
): Promise<TriageResult | null> {
  const rawError = input.rawError.trim();
  if (!rawError) return null;

  const context = [
    input.workflow ? `Workflow: ${input.workflow}` : null,
    input.step ? `Step: ${input.step}` : null,
    input.systemId ? `System: ${input.systemId}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const prompt = `You are triaging a failure from a browser-automation HR workflow. Classify the error and suggest a recovery for an operator.

${context ? context + "\n" : ""}Error:
"""
${rawError.slice(0, 4000)}
"""

Categories:
${CATEGORY_HINT}

Respond with ONLY JSON:
{"category":"<one category>","cause":"<one plain-English sentence>","suggestedRecovery":"<one concrete next step>","retriable":true|false,"confidence":0.0-1.0}`;

  const result = await completeJson({
    prompt,
    schema: TriageSchema,
    cacheDir: opts.cacheDir,
    pool: opts.pool,
    maxWaitMs: opts.maxWaitMs,
    logTag: "triage",
    estTokens: 1600,
  });
  return result;
}

export function summarizeTriage(t: TriageResult): string {
  const retry = t.retriable ? "retriable" : "not retriable";
  return `[${t.category}, ${retry}] ${t.cause} → ${t.suggestedRecovery}`;
}

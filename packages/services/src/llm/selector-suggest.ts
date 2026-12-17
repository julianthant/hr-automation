import { z } from "zod/v4";
import { completeJson } from "./complete.js";
import type { CompleteOptions } from "./complete.js";

export interface SelectorCandidate {
  selector: string;
  rationale: string;
  confidence: number;
}

const SuggestSchema = z.object({
  candidates: z.array(
    z.object({
      selector: z.string().min(1),
      rationale: z.string().min(1),
      confidence: z.number().min(0).max(1),
    }),
  ),
});

export interface SuggestSelectorsInput {
  snapshot: string;
  intent: string;
  current?: string;
}

export async function suggestSelectors(
  input: SuggestSelectorsInput,
  opts: Pick<CompleteOptions, "cacheDir" | "pool" | "maxWaitMs"> = {},
): Promise<SelectorCandidate[] | null> {
  const snapshot = input.snapshot.trim();
  const intent = input.intent.trim();
  if (!snapshot || !intent) return null;

  const prompt = `You are repairing a Playwright selector for a browser-automation workflow.

Target element (plain English): ${intent}
${input.current ? `Current selector that no longer matches: ${input.current}\n` : ""}
Accessibility snapshot of the page (roles, names, refs):
"""
${snapshot.slice(0, 8000)}
"""

Propose up to 5 candidate Playwright locators for the target, MOST LIKELY FIRST.
Prefer robust role/name/label/text locators (getByRole, getByLabel, getByText,
getByPlaceholder) over brittle nth-child CSS. Only use elements that appear in
the snapshot — do not invent refs or names.

Respond with ONLY JSON:
{"candidates":[{"selector":"getByRole('button',{name:'Save'})","rationale":"...","confidence":0.0-1.0}]}
Empty array if nothing in the snapshot plausibly matches.`;

  const result = await completeJson({
    prompt,
    schema: SuggestSchema,
    cacheDir: opts.cacheDir,
    pool: opts.pool,
    maxWaitMs: opts.maxWaitMs,
    logTag: "selector",
    estTokens: 3000,
  });
  return result ? result.candidates : null;
}

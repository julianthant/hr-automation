import { z } from "zod/v4";
import { normalizeUcpathEmployeeId } from "@hr-automation/domain/identity/eid";

export const LLM_HIGH_CONFIDENCE = 0.6;

export function applyDisambiguationStd<R extends { warnings?: string[] }>(args: {
  record: R;
  result: { eid?: string | null; confidence: number };
  writeEid: (record: R, eid: string) => R;
  noMatch: { matchSource: string; warning: string };
}): R {
  const { record, result } = args;
  const resultEid = normalizeUcpathEmployeeId(result.eid ?? "");
  if (resultEid.length === 0) {
    return {
      ...args.writeEid(record, ""),
      matchState: "lookup-pending",
      matchSource: args.noMatch.matchSource,
      warnings: [...(record.warnings ?? []), args.noMatch.warning],
    };
  }

  if (result.confidence < LLM_HIGH_CONFIDENCE) {
    return {
      ...args.writeEid(record, resultEid),
      matchState: "lookup-pending",
      matchSource: "llm",
      matchConfidence: result.confidence,
      warnings: [
        ...(record.warnings ?? []),
        `LLM picked EID ${resultEid} but low confidence (${result.confidence.toFixed(2)}) — review`,
      ],
    };
  }

  return {
    ...args.writeEid(record, resultEid),
    matchState: "matched",
    matchSource: "llm",
    matchConfidence: result.confidence,
    warnings: record.warnings ?? [],
  };
}

export const VerificationSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("verified"),
    hrStatus: z.string(),
    department: z.string(),
    screenshotFilename: z.string(),
    checkedAt: z.string(),
  }),
  z.object({
    state: z.literal("inactive"),
    hrStatus: z.string(),
    department: z.string().optional(),
    screenshotFilename: z.string(),
    checkedAt: z.string(),
  }),
  z.object({
    state: z.literal("non-hdh"),
    hrStatus: z.string(),
    department: z.string(),
    screenshotFilename: z.string(),
    checkedAt: z.string(),
  }),
  z.object({
    state: z.literal("lookup-failed"),
    error: z.string(),
    checkedAt: z.string(),
  }),
]);

export type Verification = z.infer<typeof VerificationSchema>;

export const DocumentTypeSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim().toLowerCase() === "unknown" ? "unknown" : "expected"),
  z.enum(["expected", "unknown"]),
);

export const MatchStateSchema = z.enum([
  "extracted",
  "matched",
  "lookup-pending",
  "lookup-running",
  "resolved",
  "unresolved",
]);

export type MatchState = z.infer<typeof MatchStateSchema>;

export function ocrChildItemIdPrefix(formType: string): string {
  switch (formType) {
    case "oath": return "ocr-oath";
    case "emergency-contact": return "ocr-ec";
    case "verify": return "ocr-verify";
    default: return `ocr-${formType}`;
  }
}

export function isForceResearchFlagRecord(record: unknown): boolean {
  return (record as { forceResearch?: unknown } | null)?.forceResearch === true;
}

export function assertCarryForwardKindCompatible(
  specName: string,
  v1Kind: unknown,
  v2Kind: unknown,
): void {
  const k1 = typeof v1Kind === "string" ? v1Kind : undefined;
  const k2 = typeof v2Kind === "string" ? v2Kind : undefined;
  if (k1 !== undefined && k2 !== undefined && k1 !== k2) {
    throw new Error(
      `${specName}.applyCarryForward: cross-form-kind carry-forward not supported (v1=${k1}, v2=${k2})`,
    );
  }
}

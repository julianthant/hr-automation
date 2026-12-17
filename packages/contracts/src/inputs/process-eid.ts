import { z } from "zod/v4";

export const ProcessEidSheetInputSchema = z.object({
  source: z.literal("roster-sheet"),
  sheet: z.string().trim().min(1).optional(),
  rosterPath: z.string().trim().min(1).optional(),
});

export const ProcessEidPersonInputSchema = z.object({
  source: z.literal("person"),
  livedName: z.string().trim().min(1),
  legalName: z.string().trim().min(1).optional(),
  transactionId: z.string().trim().regex(/^T\d{4,}$/i),
  sheet: z.string().trim().min(1),
  rosterRow: z.number().int().positive(),
  rosterConflict: z.string().trim().min(1).optional(),
});

export const ProcessEidInputSchema = z.discriminatedUnion("source", [
  ProcessEidSheetInputSchema,
  ProcessEidPersonInputSchema,
]);

export type ProcessEidSheetInput = z.infer<typeof ProcessEidSheetInputSchema>;
export type ProcessEidPersonInput = z.infer<typeof ProcessEidPersonInputSchema>;
export type ProcessEidInput = z.infer<typeof ProcessEidInputSchema>;

export function isProcessEidPersonInput(
  input: ProcessEidInput,
): input is ProcessEidPersonInput {
  return input.source === "person";
}

export function processEidSheetLabel(input: ProcessEidSheetInput): string {
  if (input.sheet) return input.sheet;
  if (input.rosterPath) {
    const separator = input.rosterPath.lastIndexOf("/");
    return separator >= 0
      ? input.rosterPath.slice(separator + 1)
      : input.rosterPath;
  }
  return "Newest onboarding roster";
}

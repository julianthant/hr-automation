import { z } from "zod/v4";

export function toIsoDate(value: string): string {
  const [month, day, year] = value.split("/");
  return `${year}-${month}-${day}`;
}

export const SalaryCostTransferInputSchema = z.strictObject({
  emplId: z.string().regex(/^\d{5,}$/, "Employee ID must be numeric (5+ digits)"),
  effectiveDate: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, "Effective date must be MM/DD/YYYY")
    .refine((value) => z.iso.date().safeParse(toIsoDate(value)).success, "Effective date must be a real calendar date"),
  positionNumber: z.string().regex(/^\d{8}$/, "Position number must be 8 digits"),
  dryRun: z.boolean().optional(),
});

export type SalaryCostTransferInput = z.infer<typeof SalaryCostTransferInputSchema>;

export function salaryCostTransferItemId(input: SalaryCostTransferInput): string {
  return `${input.emplId}-${input.positionNumber}-${toIsoDate(input.effectiveDate)}`;
}

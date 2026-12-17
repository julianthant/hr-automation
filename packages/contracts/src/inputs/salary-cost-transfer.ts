import { EmployeeIdSchema, isCalendarDate, toIsoDate } from "./fields.js";
import { z } from "zod/v4";

export { toIsoDate };

export const SalaryCostTransferInputSchema = z.strictObject({
  emplId: EmployeeIdSchema,
  effectiveDate: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, "Effective date must be MM/DD/YYYY")
    .refine(isCalendarDate, "Effective date must be a real calendar date"),
  positionNumber: z.string().regex(/^\d{8}$/, "Position number must be 8 digits"),
  dryRun: z.boolean().optional(),
});

export type SalaryCostTransferInput = z.infer<typeof SalaryCostTransferInputSchema>;

export function salaryCostTransferItemId(input: SalaryCostTransferInput): string {
  return `${input.emplId}-${input.positionNumber}-${toIsoDate(input.effectiveDate)}`;
}

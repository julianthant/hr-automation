import { EmployeeIdSchema, isCalendarDate } from "./fields.js";
import { z } from "zod/v4";

export const WorkStudyInputSchema = z.object({
  emplId: EmployeeIdSchema,
  effectiveDate: z.string()
    .regex(/^\d{2}\/\d{2}\/\d{4}$/, { message: "Effective date must be in MM/DD/YYYY format", abort: true })
    .refine(isCalendarDate, "Effective date must be a valid calendar date"),
  emplRecord: z.string().regex(/^\d+$/, "Employment record must be numeric").optional(),
  positionNumber: z.string().regex(/^\d+$/, "Position number must be numeric").optional(),
  dryRun: z.boolean().optional(),
  verifyOnly: z.boolean().optional(),
  auditTransactionNumber: z.string().regex(/^P\d{6,}$/).optional(),
});

export type WorkStudyInput = z.infer<typeof WorkStudyInputSchema>;

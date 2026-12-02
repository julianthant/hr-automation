import { z } from "zod/v4";

const isoDate = z.iso.date();

export const WorkStudyInputSchema = z.object({
  emplId: z.string().regex(/^\d{5,}$/, "Employee ID must be numeric (5+ digits)"),
  effectiveDate: z.string()
    .regex(/^\d{2}\/\d{2}\/\d{4}$/, { message: "Effective date must be in MM/DD/YYYY format", abort: true })
    .refine((value) => {
      const [month, day, year] = value.split("/");
      return isoDate.safeParse([year, month, day].join("-")).success;
    }, "Effective date must be a valid calendar date"),
  emplRecord: z.string().regex(/^\d+$/, "Employment record must be numeric").optional(),
  positionNumber: z.string().regex(/^\d+$/, "Position number must be numeric").optional(),
  dryRun: z.boolean().optional(),
  verifyOnly: z.boolean().optional(),
  auditTransactionNumber: z.string().regex(/^P\d{6,}$/).optional(),
});

export type WorkStudyInput = z.infer<typeof WorkStudyInputSchema>;

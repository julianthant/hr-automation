import { z } from "zod/v4";

export const CompUpdateInputSchema = z.object({
  emplId: z.string().regex(/^\d{5,}$/, "Employee ID must be numeric (5+ digits)"),
  dryRun: z.boolean().optional(),
});

export type CompUpdateInput = z.infer<typeof CompUpdateInputSchema>;

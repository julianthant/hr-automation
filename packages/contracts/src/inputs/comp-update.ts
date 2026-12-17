import { EmployeeIdSchema } from "./fields.js";
import { z } from "zod/v4";

export const CompUpdateInputSchema = z.object({
  emplId: EmployeeIdSchema,
  dryRun: z.boolean().optional(),
});

export type CompUpdateInput = z.infer<typeof CompUpdateInputSchema>;

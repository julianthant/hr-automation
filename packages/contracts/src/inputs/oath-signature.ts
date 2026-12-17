import { EmployeeIdSchema } from "./fields.js";
import { z } from "zod/v4";
import { PARENT_SUBJECT_FRAGMENT } from "./delegation.js";

export const OathSignatureInputSchema = z.object({
  emplId: EmployeeIdSchema,
  name: z.string().optional(),
  date: z
    .string()
    .regex(/^\d{2}\/\d{2}\/\d{4}$/, "Date must be in MM/DD/YYYY format")
    .optional(),
  dryRun: z.boolean().optional(),
  ...PARENT_SUBJECT_FRAGMENT,
});

export type OathSignatureInput = z.infer<typeof OathSignatureInputSchema>;
export type OathSignerInput = OathSignatureInput;

import { EmployeeIdSchema } from "./fields.js";
import { z } from "zod/v4";

export const KronosPayRuleInputSchema = z.object({
  emplId: EmployeeIdSchema,
});

export type KronosPayRuleInput = z.infer<typeof KronosPayRuleInputSchema>;

import { z } from "zod/v4";
import { PARENT_SUBJECT_FRAGMENT } from "@hr-automation/contracts/inputs/delegation";

export const I9LookupInputSchema = z.object({
  lastName: z.string().min(1, "Last name is required"),
  firstName: z.string().min(1, "First name is required"),
  ssn: z.string().optional(),
  ...PARENT_SUBJECT_FRAGMENT,
});

export type I9LookupInput = z.infer<typeof I9LookupInputSchema>;

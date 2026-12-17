import { NUMERIC_EID } from "@hr-automation/domain/identity/eid";
import { z } from "zod/v4";
import { DELEGATION_CONTEXT_FRAGMENT } from "./delegation.js";

declare const __HRAUTO_STAGED__: boolean;

export const CrmDocDownloadInputSchema = z.object({
  email: z.string().email().optional(),
  emplId: z.string().regex(NUMERIC_EID, "EID must be numeric (5+ digits)").optional(),
  firstName: z.string().min(1).optional(),
  lastName: z.string().min(1).optional(),
  middleName: z.string().optional(),
  livedName: z.string().optional(),
  folderPath: z.string().min(1).refine(() => typeof __HRAUTO_STAGED__ === "undefined").optional(),
  docIndices: z.array(z.number().int().min(0)).nonempty().optional(),
  ...DELEGATION_CONTEXT_FRAGMENT,
}).refine((input) => input.email || input.emplId, {
  message: "email or emplId is required",
});

export type CrmDocDownloadInput = z.infer<typeof CrmDocDownloadInputSchema>;

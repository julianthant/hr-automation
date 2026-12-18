import { z } from "zod/v4";

export const I9CheckMemberInputSchema = z.object({
  mode: z.literal("i9-check"),
  person: z.object({
    name: z.string().min(1),
    lastName: z.string().optional(),
    firstName: z.string().optional(),
    middleInitial: z.string().optional(),
    ssn: z.string().regex(/^\d{9}$/).optional(),
    dob: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/).optional(),
    hireDate: z.string().optional(),
    sourcePage: z.number().int().positive().optional(),
    section2Page: z.number().int().positive().optional(),
    orphanSection2: z.boolean().optional(),
  }),
  roster: z
    .object({
      ppsEid: z.string().optional(),
      ppsEidPadded: z.string().optional(),
      emplId: z.string().optional(),
      separationDate: z.string().optional(),
    })
    .optional(),
  ocrSessionId: z.string().min(1),
  ocrRunId: z.string().min(1),
  recordIndex: z.number().int().nonnegative(),
});

export type I9CheckMemberInput = z.infer<typeof I9CheckMemberInputSchema>;

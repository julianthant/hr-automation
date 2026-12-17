import { z } from "zod/v4";

export const SeparationInputSchema = z.object({
  docId: z.string().min(1),
  dryRun: z.boolean().optional(),
  emplRecord: z.string().optional(),
});
export type SeparationInput = z.infer<typeof SeparationInputSchema>;

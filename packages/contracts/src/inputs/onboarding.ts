import { z } from "zod/v4";

export const PostalCodeSchema = z.string().regex(
  /^\d{5}(-\d{4})?$/,
  "Postal code must be XXXXX or XXXXX-XXXX format",
);

export const ONBOARDING_HIRE_MODES = ["new-hire", "rehire"] as const;
export type OnboardingHireMode = (typeof ONBOARDING_HIRE_MODES)[number];

export const OnboardingInputSchema = z.object({
  email: z.string().email(),
  dryRun: z.boolean().optional(),
  mode: z.enum(ONBOARDING_HIRE_MODES).optional(),
  rosterPath: z.string().optional(),
  postalCodeOverride: PostalCodeSchema.optional(),
});
export type OnboardingInput = z.infer<typeof OnboardingInputSchema>;

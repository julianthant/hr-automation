import { z } from "zod";
import {
  displayPersonName,
  normalizeName,
  parseLastFirstName,
} from "@hr-automation/domain/identity/person-name";
import {
  normalizeUcpathEmployeeId,
  isUcpathEmployeeId,
  normalizeEid,
} from "@hr-automation/domain/identity/eid";
import { PARENT_SUBJECT_FRAGMENT } from "./delegation.js";

export { normalizeName };

export const PERSON_LOOKUP_MODES = ["search", "match"] as const;

const PERSON_LOOKUP_SHARED_FRAGMENT = {
  mode: z.enum(PERSON_LOOKUP_MODES).default("search"),
  crmCheck: z.boolean().optional(),
  ...PARENT_SUBJECT_FRAGMENT,
};

export const PersonLookupNameInputSchema = z.object({
  name: z.string().min(1),
  keepNonHdh: z.boolean().optional(),
  ...PERSON_LOOKUP_SHARED_FRAGMENT,
  includeCrmDates: z.boolean().optional(),
});

export const PersonLookupEidInputSchema = z.object({
  emplId: z.string()
    .transform((value) => normalizeUcpathEmployeeId(value))
    .pipe(z.string().regex(/^10\d{6}$/, "Empl ID must be 8 digits starting with 10")),
  name: z.string().min(1).optional(),
  keepNonHdh: z.boolean().optional(),
  ...PERSON_LOOKUP_SHARED_FRAGMENT,
  includeCrmDates: z.boolean().optional(),
});

export const PersonLookupMatchInputSchema = z
  .object({
    lastName: z.string().min(1, "Last name is required"),
    firstName: z.string().min(1, "First name is required"),
    ssn: z.string().optional(),
    dob: z.string().optional(),
    ...PERSON_LOOKUP_SHARED_FRAGMENT,
  })
  .refine((input) => Boolean(input.ssn?.trim() || input.dob?.trim()), {
    message:
      "UCPath person search requires an SSN or a date of birth — provide at least one",
  });

export const PersonLookupItemSchema = z.union([
  PersonLookupNameInputSchema,
  PersonLookupEidInputSchema,
  PersonLookupMatchInputSchema,
]);

export type PersonLookupItem = z.input<typeof PersonLookupItemSchema>;
export type PersonLookupNameInput = z.input<typeof PersonLookupNameInputSchema>;
export type PersonLookupEidInput = z.input<typeof PersonLookupEidInputSchema>;
export type PersonLookupMatchInput = z.input<typeof PersonLookupMatchInputSchema>;
export type PersonLookupSearchInput = PersonLookupNameInput | PersonLookupEidInput;
export type PersonLookupMode = (typeof PERSON_LOOKUP_MODES)[number];

export function isEidInput(input: PersonLookupItem): input is PersonLookupEidInput {
  return "emplId" in input;
}

export function isMatchInput(input: PersonLookupItem): input is PersonLookupMatchInput {
  return "lastName" in input && "firstName" in input;
}

export function resolvePersonLookupMode(input: PersonLookupItem): PersonLookupMode {
  return input.mode === "match" ? "match" : "search";
}

export function defaultPersonLookupCrmCheck(mode: PersonLookupMode): boolean {
  return mode === "search";
}

export function resolvePersonLookupCrmCheck(input: PersonLookupItem): boolean {
  return input.crmCheck ?? defaultPersonLookupCrmCheck(resolvePersonLookupMode(input));
}

function matchInputName(input: PersonLookupMatchInput): string {
  return displayPersonName(`${input.lastName}, ${input.firstName}`);
}

function matchInputPresenceHint(input: PersonLookupMatchInput): string {
  return [input.dob?.trim() ? "DOB" : "", input.ssn?.trim() ? "SSN" : ""]
    .filter(Boolean)
    .join(" + ");
}

export function parsePersonLookupMatchLine(line: string): PersonLookupMatchInput {
  const raw = line.trim();
  const parts = raw.split(",").map((part) => part.trim());
  if (parts.length < 3) {
    throw new Error(
      `Person Lookup Match input "${raw}" must contain name, DOB, and SSN fields`,
    );
  }

  const dobRaw = parts.at(-2) ?? "";
  const ssnRaw = parts.at(-1) ?? "";
  const nameRaw = parts.slice(0, -2).join(", ");
  const parsedName = parseLastFirstName(nameRaw);
  if (!parsedName) {
    throw new Error(
      `Person Lookup Match input "${raw}" must name the person as "Last, First"`,
    );
  }

  const dob = /^x$/i.test(dobRaw) ? undefined : dobRaw;
  const ssn = /^x$/i.test(ssnRaw) ? undefined : ssnRaw;
  if (!dob?.trim() && !ssn?.trim()) {
    throw new Error(
      `Person Lookup Match input "${raw}" cannot use x for both DOB and SSN`,
    );
  }
  return PersonLookupMatchInputSchema.parse({
    mode: "match",
    lastName: parsedName.lastName,
    firstName: parsedName.firstName,
    ...(dob ? { dob } : {}),
    ...(ssn ? { ssn } : {}),
  });
}

export function buildPersonLookupCliInput(query: string): PersonLookupNameInput | { emplId: string } {
  const trimmed = query.trim();
  if (trimmed.length > 0 && /^[\d\s-]+$/.test(trimmed) && isUcpathEmployeeId(normalizeEid(trimmed))) {
    return { emplId: query };
  }
  return { name: query };
}

export function displayPersonLookupInput(input: PersonLookupItem): string {
  if (isMatchInput(input)) {
    const hint = matchInputPresenceHint(input);
    return `${matchInputName(input)}${hint ? ` (${hint})` : ""}`;
  }
  if (isEidInput(input)) return input.name ? `${input.name} (${input.emplId})` : input.emplId;
  return displayPersonName(input.name) || input.name.trim();
}

export function derivePersonLookupItemId(input: PersonLookupItem): string {
  if (isMatchInput(input)) return displayPersonLookupInput(input);
  if (isEidInput(input)) return input.emplId;
  return normalizeName(input.name);
}

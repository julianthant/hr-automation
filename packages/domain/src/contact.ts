export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  const intl = formatInternationalPhone(digits);
  if (intl) return intl;
  return null;
}

function formatInternationalPhone(digits: string): string | null {
  if (digits.length < 11 || digits.length > 15) return null;
  if (digits.startsWith("86") && digits.length >= 13) {
    const national = digits.slice(2);
    if (national.length >= 11) {
      return `+86 ${national.slice(0, 3)} ${national.slice(3, 7)} ${national.slice(7)}`;
    }
  }
  const ccLen = digits.startsWith("1") ? 1 : digits.length >= 12 ? 2 : 3;
  const cc = digits.slice(0, ccLen);
  const rest = digits.slice(ccLen);
  if (rest.length < 7) return null;
  const chunks: string[] = [];
  for (let i = 0; i < rest.length; i += 3) {
    chunks.push(rest.slice(i, i + 3));
  }
  return `+${cc} ${chunks.join(" ")}`.trim();
}

const US_STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO",
  montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH",
  oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
  "district of columbia": "DC",
};
const US_STATE_ABBRS = new Set(Object.values(US_STATES));

export function normalizeUsState(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if (US_STATE_ABBRS.has(upper)) return upper;
  return US_STATES[trimmed.toLowerCase()] ?? null;
}

export function normalizeZip(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 5) return digits;
  if (digits.length === 9) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return null;
}

export const CANONICAL_RELATIONSHIPS = [
  "Spouse", "Partner", "Parent", "Child", "Sibling", "Grandparent",
  "Grandchild", "Relative", "Friend", "Guardian", "Other",
] as const;
export type CanonicalRelationship = (typeof CANONICAL_RELATIONSHIPS)[number];

const RELATIONSHIP_RULES: Record<string, CanonicalRelationship> = {
  spouse: "Spouse", husband: "Spouse", wife: "Spouse", "significant other": "Partner",
  partner: "Partner", boyfriend: "Partner", girlfriend: "Partner", fiance: "Partner", fiancee: "Partner",
  mother: "Parent", father: "Parent", mom: "Parent", dad: "Parent", parent: "Parent", mum: "Parent",
  son: "Child", daughter: "Child", child: "Child", kid: "Child",
  brother: "Sibling", sister: "Sibling", sibling: "Sibling", bro: "Sibling", sis: "Sibling",
  grandmother: "Grandparent", grandfather: "Grandparent", grandma: "Grandparent",
  grandpa: "Grandparent", grandparent: "Grandparent",
  grandson: "Grandchild", granddaughter: "Grandchild", grandchild: "Grandchild",
  aunt: "Relative", uncle: "Relative", cousin: "Relative", niece: "Relative",
  nephew: "Relative", "in-law": "Relative", relative: "Relative",
  friend: "Friend", roommate: "Friend", neighbor: "Friend",
  guardian: "Guardian", other: "Other",
};

export function canonicalizeRelationshipRule(
  raw: string | null | undefined,
): CanonicalRelationship | "__already" | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if ((CANONICAL_RELATIONSHIPS as readonly string[]).includes(trimmed)) return "__already";
  if (RELATIONSHIP_RULES[lower]) return RELATIONSHIP_RULES[lower];
  if (lower.includes("in-law") || lower.includes("in law")) return "Relative";
  for (const [needle, canon] of Object.entries(RELATIONSHIP_RULES)) {
    if (lower.includes(needle)) return canon;
  }
  return null;
}

import { z } from "zod/v4";
import { log } from "@hr-automation/tracker/log";
import { completeJson } from "./complete.js";
import {
  inferEmergencyContactSameAddress,
  hasMeaningfulAddress,
} from "@hr-automation/domain/matching/match";
import { resolveAddress } from "../address/index.js";
import { isLikelyUsAddress, normalizeCountryHint } from "@hr-automation/domain/address/format";
import { isSafeStreetReplacement } from "@hr-automation/domain/address/street";

import { CANONICAL_RELATIONSHIPS, canonicalizeRelationshipRule, normalizePhone, normalizeUsState, normalizeZip, type CanonicalRelationship } from "@hr-automation/domain/contact";
export { CANONICAL_RELATIONSHIPS, canonicalizeRelationshipRule, normalizePhone, normalizeUsState, normalizeZip, type CanonicalRelationship } from "@hr-automation/domain/contact";

export interface NormalizationChange {
  field: string;
  from: string;
  to: string;
  method: "rule" | "llm" | "geocode";
}

const RelationshipLlmSchema = z.object({
  relationship: z.enum(CANONICAL_RELATIONSHIPS),
  confidence: z.number().min(0).max(1),
});

export async function canonicalizeRelationship(
  raw: string | null | undefined,
  opts: { cacheDir?: string; pool?: Parameters<typeof completeJson>[0]["pool"] } = {},
): Promise<{ value: CanonicalRelationship; method: "rule" | "llm" } | null> {
  const ruled = canonicalizeRelationshipRule(raw);
  if (ruled === "__already") return null;
  if (ruled) return { value: ruled, method: "rule" };
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;

  const result = await completeJson({
    prompt: `Map this free-text emergency-contact relationship to exactly ONE of: ${CANONICAL_RELATIONSHIPS.join(", ")}.
Input: "${trimmed}"
Respond with ONLY JSON: {"relationship":"<one of the list>","confidence":0.0-1.0}. Use "Other" if none fit.`,
    schema: RelationshipLlmSchema,
    cacheDir: opts.cacheDir,
    pool: opts.pool,
    logTag: "normalize-rel",
    estTokens: 300,
  });
  if (!result || result.confidence < 0.6) return null;
  return { value: result.relationship, method: "llm" };
}

const AddressLlmSchema = z.object({
  street: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
  zip: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
});

export async function splitAddressString(
  line: string,
  opts: { cacheDir?: string; pool?: Parameters<typeof completeJson>[0]["pool"] } = {},
): Promise<{ street: string | null; city: string | null; state: string | null; zip: string | null; country: string | null } | null> {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const result = await completeJson({
    prompt: `Split this mailing address into components. Do not invent missing parts.
Address: "${trimmed}"
Respond with ONLY JSON: {"street":"...","city":"...","state":"province or 2-letter US state","zip":"postal code","country":"2-letter ISO or country name"}. Use null for any part not present.`,
    schema: AddressLlmSchema,
    cacheDir: opts.cacheDir,
    pool: opts.pool,
    logTag: "normalize-addr",
    estTokens: 400,
  });
  if (!result) return null;
  const country = normalizeCountryHint(result.country);
  const us = country ? isLikelyUsAddress({ street: trimmed, country }) : /\b[A-Z]{2}\b/.test(trimmed) || /\d{5}(-\d{4})?\b/.test(trimmed);
  return {
    street: result.street?.trim() || null,
    city: result.city?.trim() || null,
    state: us ? (normalizeUsState(result.state) ?? (result.state?.trim() || null)) : (result.state?.trim() || null),
    zip: us ? (normalizeZip(result.zip) ?? (result.zip?.trim() || null)) : (result.zip?.trim() || null),
    country,
  };
}

interface NormalizableAddress {
  street?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  country?: string | null;
}
interface NormalizableParty {
  relationship?: string | null;
  cellPhone?: string | null;
  homePhone?: string | null;
  workPhone?: string | null;
  address?: NormalizableAddress | null;
  homeAddress?: NormalizableAddress | null;
  sameAddressAsEmployee?: boolean;
}
export interface NormalizableEcRecord {
  employee?: NormalizableParty | null;
  emergencyContact?: NormalizableParty | null;
  originallyMissing?: string[];
  warnings?: string[];
}

const PHONE_FIELDS = ["cellPhone", "homePhone", "workPhone"] as const;

function normalizeAddressInPlace(
  addr: NormalizableAddress,
  path: string,
  changes: NormalizationChange[],
): void {
  const state = normalizeUsState(addr.state);
  if (state && state !== addr.state) {
    changes.push({ field: `${path}.state`, from: addr.state ?? "", to: state, method: "rule" });
    addr.state = state;
  }
  const zip = normalizeZip(addr.zip);
  if (zip && zip !== addr.zip) {
    changes.push({ field: `${path}.zip`, from: addr.zip ?? "", to: zip, method: "rule" });
    addr.zip = zip;
  }
}

async function enrichAddressInPlace(
  addr: NormalizableAddress,
  path: string,
  changes: NormalizationChange[],
  opts: { fetch?: typeof fetch; enableGeocoding?: boolean },
): Promise<void> {
  if (opts.enableGeocoding === false) return;
  if (!hasMeaningfulAddress(addr)) return;
  const resolution = await resolveAddress(
    {
      street: addr.street,
      city: addr.city,
      state: addr.state,
      zip: addr.zip,
      country: normalizeCountryHint(addr.country),
    },
    { fetch: opts.fetch },
  );
  if (!resolution || resolution.confidence === "unverified") return;

  const before = formatAddressSummary(addr);
  const us = isLikelyUsAddress({
    street: addr.street,
    city: addr.city,
    state: addr.state,
    zip: addr.zip,
    country: resolution.address.country,
  });

  const candidateStreet = resolution.address.street;
  if (candidateStreet && !isSafeStreetReplacement(addr.street, candidateStreet)) {
    log.warn(
      `[address] rejected geocoded street "${candidateStreet}" (${resolution.source}) — `
      + `would alter the house number or unit of "${addr.street ?? ""}"; keeping the original`,
    );
  } else if (candidateStreet) {
    addr.street = candidateStreet;
  }
  addr.city = resolution.address.city || addr.city;
  addr.state = us
    ? (normalizeUsState(resolution.address.state) ?? (resolution.address.state || addr.state))
    : (resolution.address.state || addr.state);
  addr.zip = us
    ? (normalizeZip(resolution.address.zip) ?? (resolution.address.zip || addr.zip))
    : (resolution.address.zip || addr.zip);
  if (resolution.address.country) {
    addr.country = normalizeCountryHint(resolution.address.country) ?? resolution.address.country;
  } else if (addr.country) {
    addr.country = normalizeCountryHint(addr.country) ?? addr.country;
  }

  const after = formatAddressSummary(addr);
  if (before !== after) {
    changes.push({ field: path, from: before, to: after, method: "geocode" });
  }
}

function formatAddressSummary(addr: NormalizableAddress): string {
  return [addr.street, addr.city, addr.state, addr.zip, addr.country]
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

async function normalizePartyInPlace(
  party: NormalizableParty,
  path: string,
  changes: NormalizationChange[],
  opts: { cacheDir?: string; pool?: Parameters<typeof completeJson>[0]["pool"]; fetch?: typeof fetch; enableGeocoding?: boolean },
): Promise<void> {
  for (const f of PHONE_FIELDS) {
    const cur = party[f];
    const norm = normalizePhone(cur);
    if (norm && norm !== cur) {
      changes.push({ field: `${path}.${f}`, from: cur ?? "", to: norm, method: "rule" });
      party[f] = norm;
    }
  }
  for (const addrKey of ["address", "homeAddress"] as const) {
    const addr = party[addrKey];
    if (!addr || typeof addr !== "object") continue;
    const street = addr.street?.trim() ?? "";
    const needsSplit =
      street.length > 0
      && !addr.city?.trim()
      && !addr.state?.trim()
      && street.includes(",");
    if (needsSplit) {
      const split = await splitAddressString(street, opts);
      if (split?.street) {
        const merged = {
          street: split.street,
          city: split.city ?? addr.city,
          state: split.state ?? addr.state,
          zip: split.zip ?? addr.zip,
          country: split.country ?? addr.country,
        };
        changes.push({
          field: `${path}.${addrKey}`,
          from: street,
          to: [merged.street, merged.city, merged.state, merged.zip].filter(Boolean).join(", "),
          method: "llm",
        });
        party[addrKey] = merged;
      }
    }
    normalizeAddressInPlace(party[addrKey]!, `${path}.${addrKey}`, changes);
    await enrichAddressInPlace(party[addrKey]!, `${path}.${addrKey}`, changes, opts);
  }
  if (path.endsWith("emergencyContact") && party.relationship) {
    const canon = await canonicalizeRelationship(party.relationship, opts);
    if (canon && canon.value !== party.relationship) {
      changes.push({ field: `${path}.relationship`, from: party.relationship, to: canon.value, method: canon.method });
      party.relationship = canon.value;
    }
  }
}

function applySameAddressInference(
  record: NormalizableEcRecord,
  changes: NormalizationChange[],
): void {
  const contact = record.emergencyContact;
  if (!contact || typeof contact !== "object") return;
  const inferred = inferEmergencyContactSameAddress(
    record.employee?.homeAddress ?? null,
    contact,
  );
  const prevSame = contact.sameAddressAsEmployee;
  const prevAddr = contact.address;
  if (
    typeof prevSame === "boolean"
    && inferred.sameAddressAsEmployee !== prevSame
  ) {
    changes.push({
      field: "emergencyContact.sameAddressAsEmployee",
      from: String(prevSame ?? ""),
      to: String(inferred.sameAddressAsEmployee),
      method: "rule",
    });
    contact.sameAddressAsEmployee = inferred.sameAddressAsEmployee;
  }
  if (inferred.address !== prevAddr) {
    contact.address = inferred.address ?? null;
  }
  if (
    inferred.sameAddressAsEmployee
    && hasMeaningfulAddress(record.employee?.homeAddress)
    && !hasMeaningfulAddress(contact.address)
    && (record as { originallyMissing?: string[] }).originallyMissing?.includes("emergencyContact.address")
  ) {
    (record as { warnings?: string[] }).warnings = [
      ...((record as { warnings?: string[] }).warnings ?? []),
      "Contact address was illegible on the paper — verify same-address checkbox",
    ];
  }
}

export async function normalizeEmergencyContactRecord(
  record: NormalizableEcRecord,
  opts: { cacheDir?: string; pool?: Parameters<typeof completeJson>[0]["pool"]; fetch?: typeof fetch; enableGeocoding?: boolean } = {},
): Promise<NormalizationChange[]> {
  const changes: NormalizationChange[] = [];
  try {
    if (record.emergencyContact && typeof record.emergencyContact === "object") {
      await normalizePartyInPlace(record.emergencyContact, "emergencyContact", changes, opts);
    }
    if (record.employee && typeof record.employee === "object") {
      await normalizePartyInPlace(record.employee, "employee", changes, opts);
    }
    applySameAddressInference(record, changes);
  } catch (err) {
    log.warn(`[normalize-contact] normalization error (kept original values): ${err instanceof Error ? err.message : String(err)}`);
  }
  return changes;
}

export function summarizeNormalizationChanges(changes: NormalizationChange[]): string | null {
  if (changes.length === 0) return null;
  const parts = changes.map((c) => `${c.field.split(".").pop()} "${c.from}"→"${c.to}"`);
  return `Normalized: ${parts.join("; ")}`;
}

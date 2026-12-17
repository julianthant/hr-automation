import { normalizeEid } from "../identity/eid.js";
import { isUsCountry } from "../address/format.js";
import { levenshteinDistance } from "./levenshtein.js";

export interface NameMatchResult {
  score: number;
  reason: "exact" | "token-set" | "fuzzy" | "none";
}

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function scoreNameMatch(a: string, b: string): NameMatchResult {
  const at = tokenize(a);
  const bt = tokenize(b);
  return scoreNameMatchFromTokens(
    at, [...at].sort().join(" "), new Set(at),
    bt, [...bt].sort().join(" "), new Set(bt),
  );
}

function scoreNameMatchFromTokens(
  at: readonly string[],
  aSorted: string,
  aSet: ReadonlySet<string>,
  bt: readonly string[],
  bSorted: string,
  bSet: ReadonlySet<string>,
): NameMatchResult {
  if (at.length === 0 || bt.length === 0) return { score: 0, reason: "none" };
  if (aSorted === bSorted) return { score: 1.0, reason: "exact" };

  const inter = [...aSet].filter((x) => bSet.has(x));
  if (aSet.size >= 2 && bSet.size >= 2 && inter.length / Math.min(aSet.size, bSet.size) >= 0.8) {
    return { score: 0.9, reason: "token-set" };
  }

  const d = levenshteinDistance(at.join(" "), bt.join(" "));
  if (d <= 2) return { score: 0.7, reason: "fuzzy" };

  return { score: 0, reason: "none" };
}

export const TOKEN_VARIANT_MAX = 2;

export type NameSimilarityTier = "same" | "similar" | "different";

export function findRosterRowByEid(
  roster: readonly RosterRow[],
  eid: string,
): RosterRow | undefined {
  const needle = normalizeEid(eid);
  if (!needle) return undefined;
  return roster.find((row) => normalizeEid(row.eid) === needle);
}

export function evaluateRosterIdentityTrust(
  ocrName: string,
  eid: string,
  roster: readonly RosterRow[],
): { row: RosterRow; tier: NameSimilarityTier } | null {
  const row = findRosterRowByEid(roster, eid);
  if (!row?.eid) return null;
  return { row, tier: classifyNameSimilarity(ocrName ?? "", row.name) };
}

export function shouldSkipPersonLookupForRosterTrust(tier: NameSimilarityTier): boolean {
  return tier === "same" || tier === "similar";
}

export function classifyNameSimilarity(a: string, b: string): NameSimilarityTier {
  const at = tokenize(a);
  const bt = tokenize(b);
  if (at.length === 0 || bt.length === 0) return "different";

  if ([...at].sort().join(" ") === [...bt].sort().join(" ")) return "same";

  const [small, large] = at.length <= bt.length ? [at, bt] : [bt, at];
  let anyVariant = false;
  for (const token of small) {
    let best = Infinity;
    for (const other of large) {
      best = Math.min(best, levenshteinDistance(token, other));
      if (best === 0) break;
    }
    if (best > TOKEN_VARIANT_MAX) return "different";
    if (best > 0) anyVariant = true;
  }
  return anyVariant ? "similar" : "same";
}

export function correctNameSpelling(name: string, authoritative: string): string {
  const authTokens = authoritative.trim().split(/\s+/).filter(Boolean);
  if (authTokens.length === 0) return name;
  const authLower = authTokens.map((t) => t.toLowerCase());
  return name.replace(/[A-Za-z]+/g, (word) => {
    const lw = word.toLowerCase();
    if (authLower.includes(lw)) return word;
    let best: { token: string; d: number } | null = null;
    for (let i = 0; i < authTokens.length; i++) {
      const d = levenshteinDistance(lw, authLower[i]);
      if (d <= TOKEN_VARIANT_MAX && (best === null || d < best.d)) {
        best = { token: authTokens[i], d };
      }
    }
    return best ? best.token : word;
  });
}

const ABBREV: Record<string, string> = {
  st: "street",
  str: "street",
  ave: "avenue",
  av: "avenue",
  blvd: "boulevard",
  rd: "road",
  dr: "drive",
  ln: "lane",
  ct: "court",
  pl: "place",
  pkwy: "parkway",
  ter: "terrace",
  apt: "apartment",
  "#": "apartment",
  ste: "suite",
  n: "north",
  s: "south",
  e: "east",
  w: "west",
  ne: "northeast",
  nw: "northwest",
  se: "southeast",
  sw: "southwest",
};

const STATE_NAMES: Record<string, string> = {
  al: "alabama",
  ak: "alaska",
  az: "arizona",
  ar: "arkansas",
  ca: "california",
  co: "colorado",
  ct: "connecticut",
  de: "delaware",
  fl: "florida",
  ga: "georgia",
  hi: "hawaii",
  id: "idaho",
  il: "illinois",
  in: "indiana",
  ia: "iowa",
  ks: "kansas",
  ky: "kentucky",
  la: "louisiana",
  me: "maine",
  md: "maryland",
  ma: "massachusetts",
  mi: "michigan",
  mn: "minnesota",
  ms: "mississippi",
  mo: "missouri",
  mt: "montana",
  ne: "nebraska",
  nv: "nevada",
  nh: "new hampshire",
  nj: "new jersey",
  nm: "new mexico",
  ny: "new york",
  nc: "north carolina",
  nd: "north dakota",
  oh: "ohio",
  ok: "oklahoma",
  or: "oregon",
  pa: "pennsylvania",
  ri: "rhode island",
  sc: "south carolina",
  sd: "south dakota",
  tn: "tennessee",
  tx: "texas",
  ut: "utah",
  vt: "vermont",
  va: "virginia",
  wa: "washington",
  wv: "west virginia",
  wi: "wisconsin",
  wy: "wyoming",
};

export interface AddressLike {
  street?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  country?: string | null;
}

export interface NormalizedAddress {
  street: string;
  city: string;
  state: string;
  zip: string;
}

function expandTokens(s: string): string {
  return s
    .split(/\s+/)
    .map((tok) => {
      const cleaned = tok.replace(/[.,;:#]/g, "");
      return ABBREV[cleaned.toLowerCase()] ?? cleaned;
    })
    .filter(Boolean)
    .join(" ");
}

export function normalizeUsAddress(a: AddressLike): NormalizedAddress {
  const street = expandTokens(a.street ?? "")
    .toLowerCase()
    .replace(/[.,;:]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const city = (a.city ?? "")
    .toLowerCase()
    .replace(/[.,;:]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const stateRaw = (a.state ?? "").toLowerCase().trim();
  const state = STATE_NAMES[stateRaw] ?? stateRaw;
  const zip = (a.zip ?? "").replace(/[^0-9-]/g, "").split("-")[0] ?? "";
  return { street, city, state, zip };
}

export function compareUsAddresses(
  a: AddressLike | null | undefined,
  b: AddressLike | null | undefined,
): "match" | "differ" | "missing" {
  if (!a || !b || !a.street || !b.street) return "missing";
  const an = normalizeUsAddress(a);
  const bn = normalizeUsAddress(b);

  if (!an.zip || !bn.zip) return "missing";
  if (an.zip !== bn.zip) return "differ";

  const d = levenshteinDistance(an.street, bn.street);
  return d <= 3 ? "match" : "differ";
}

export function formatAddressOneLine(addr: AddressLike | null | undefined): string {
  if (!addr) return "";
  return [addr.street, addr.city, addr.state, addr.zip, addr.country]
    .map((p) => (p ?? "").trim())
    .filter((p) => p.length > 0)
    .join(", ");
}

export function hasMeaningfulAddress(addr: AddressLike | null | undefined): boolean {
  return formatAddressOneLine(addr).trim().length > 0;
}

function contactHasExtractedAddress(addr: AddressLike | null | undefined): boolean {
  return (addr?.street ?? "").trim().length > 0;
}

function normalizeAddressLine(s: string): string {
  return s
    .toLowerCase()
    .replace(/[.,;:]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function inferEmergencyContactSameAddress(
  employeeHome: AddressLike | null | undefined,
  contact: {
    sameAddressAsEmployee?: boolean;
    address?: AddressLike | null;
  },
): { sameAddressAsEmployee: boolean; address: AddressLike | null | undefined } {
  const contactHas = contactHasExtractedAddress(contact.address);
  if (!contactHas) {
    return {
      sameAddressAsEmployee: contact.sameAddressAsEmployee ?? true,
      address: contact.address ?? null,
    };
  }
  const employeeHas = hasMeaningfulAddress(employeeHome);
  if (!employeeHas) {
    return { sameAddressAsEmployee: false, address: contact.address };
  }

  const contactCountry = (contact.address?.country ?? "").trim();
  if (contactCountry && !isUsCountry(contactCountry)) {
    return { sameAddressAsEmployee: false, address: contact.address };
  }

  const usCompare = compareUsAddresses(employeeHome, contact.address);
  if (usCompare === "match") {
    return { sameAddressAsEmployee: true, address: null };
  }
  if (usCompare === "differ") {
    return { sameAddressAsEmployee: false, address: contact.address };
  }

  const empLine = normalizeAddressLine(formatAddressOneLine(employeeHome));
  const conLine = normalizeAddressLine(formatAddressOneLine(contact.address));
  if (empLine && conLine) {
    const same =
      empLine === conLine || levenshteinDistance(empLine, conLine) <= 3;
    return same
      ? { sameAddressAsEmployee: true, address: null }
      : { sameAddressAsEmployee: false, address: contact.address };
  }

  return { sameAddressAsEmployee: false, address: contact.address };
}

export interface RosterRow {
  eid: string;
  name: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
}

export interface TokenizedRosterRow extends RosterRow {
  readonly _nameTokens: string[];
  readonly _nameSorted: string;
  readonly _nameSet: Set<string>;
}

export function precomputeRoster(roster: readonly RosterRow[]): TokenizedRosterRow[] {
  return roster.map((row) => {
    const tokens = tokenize(row.name);
    return { ...row, _nameTokens: tokens, _nameSorted: [...tokens].sort().join(" "), _nameSet: new Set(tokens) };
  });
}

export interface RosterMatchResult {
  candidates: Array<{
    eid: string;
    name: string;
    score: number;
    reason: NameMatchResult["reason"];
  }>;
  bestScore: number;
}

export function matchAgainstRoster(
  roster: readonly RosterRow[],
  targetName: string,
): RosterMatchResult {
  const bt = tokenize(targetName);
  const bSorted = [...bt].sort().join(" ");
  const bSet = new Set(bt);
  const scored = roster
    .map((row) => {
      const pre = row as Partial<TokenizedRosterRow>;
      const at = pre._nameTokens ?? tokenize(row.name);
      const aSorted = pre._nameSorted ?? [...at].sort().join(" ");
      const aSet = pre._nameSet ?? new Set(at);
      const m = scoreNameMatchFromTokens(at, aSorted, aSet, bt, bSorted, bSet);
      return { eid: row.eid, name: row.name, score: m.score, reason: m.reason };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  return { candidates: scored, bestScore: scored[0]?.score ?? 0 };
}

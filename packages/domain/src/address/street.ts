export function parseHouseNumber(street: string | null | undefined): string | null {
  const m = /^\s*(\d+[A-Za-z]?(?:[-–]\d+[A-Za-z]?)?)(?=\s|$)/.exec(street ?? "");
  return m ? m[1] : null;
}

const UNIT_KEYWORDS =
  "apt|apartment|unit|ste|suite|fl|floor|rm|room|bldg|building|lot|spc|trlr|trailer";
const UNIT_RE = new RegExp(String.raw`(?:\b(?:${UNIT_KEYWORDS})\b\.?\s*#?\s*[\w-]+|#\s*[\w-]+)`, "gi");

export function extractUnitTokens(street: string | null | undefined): string[] {
  const matches = (street ?? "").match(UNIT_RE) ?? [];
  return matches.map((t) => t.replace(/[.\s#]+/g, "").toLowerCase());
}

export function extractUnitSuffix(street: string | null | undefined): string | null {
  const line = (street ?? "").trim();
  if (!line) return null;
  UNIT_RE.lastIndex = 0;
  const m = UNIT_RE.exec(line);
  if (!m || m.index == null) return null;
  return line.slice(m.index).replace(/^[,\s]+/, "").trim() || null;
}

export function composeResolvedStreet(originalStreet: string | null | undefined, streetName: string): string {
  const name = streetName.trim();
  if (!name) return "";
  const house = parseHouseNumber(originalStreet);
  const unit = extractUnitSuffix(originalStreet);
  return [house, name, unit].filter(Boolean).join(" ");
}

export function isSafeStreetReplacement(
  original: string | null | undefined,
  candidate: string | null | undefined,
): boolean {
  const cand = (candidate ?? "").trim();
  if (!cand) return false;
  if (parseHouseNumber(original) !== parseHouseNumber(cand)) return false;
  const candUnits = new Set(extractUnitTokens(cand));
  return extractUnitTokens(original).every((t) => candUnits.has(t));
}

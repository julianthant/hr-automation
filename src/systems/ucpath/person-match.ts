export interface PersonMatchCandidate {
  personId: string;
  firstName: string;
  lastName: string;
  nationalIdLast4: string;
  dobMonthDay: string;
}

export interface PersonMatchHireIdentity {
  ssnLast4?: string;
  dob?: string;
}

export function normalizeNationalIdLast4(raw: string | null | undefined): string {
  const m = /(\d{4})\s*$/.exec((raw ?? "").trim());
  return m ? m[1] : "";
}

export function normalizeDobMonthDay(raw: string | null | undefined): string {
  const m = /^\s*(\d{1,2})\/(\d{1,2})(?:\/|\s|$)/.exec(raw ?? "");
  if (!m) return "";
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  return `${month}/${day}`;
}

export function ssnLast4(raw: string | null | undefined): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : "";
}

export function candidateExcludedByHardIdentifier(
  candidate: PersonMatchCandidate,
  hire: PersonMatchHireIdentity,
): boolean {
  const hireDob = normalizeDobMonthDay(hire.dob);
  const candDob = normalizeDobMonthDay(candidate.dobMonthDay);
  if (hireDob && candDob && hireDob !== candDob) return true;
  const hireSsn4 = ssnLast4(hire.ssnLast4);
  const candSsn4 = normalizeNationalIdLast4(candidate.nationalIdLast4);
  if (hireSsn4 && candSsn4 && hireSsn4 !== candSsn4) return true;
  return false;
}

export interface PersonMatchDecision {
  proceed: boolean;
  unresolved: PersonMatchCandidate[];
  reasons: Array<{ personId: string; reason: "hard-identifier-mismatch" | "operator-reviewed" | "unresolved" }>;
}

export function decidePersonMatchContinue(
  candidates: readonly PersonMatchCandidate[],
  hire: PersonMatchHireIdentity,
  notMatchEids: readonly string[],
): PersonMatchDecision {
  const reviewed = new Set(notMatchEids.map((e) => e.trim()).filter(Boolean));
  const reasons: PersonMatchDecision["reasons"] = [];
  const unresolved: PersonMatchCandidate[] = [];
  for (const c of candidates) {
    if (candidateExcludedByHardIdentifier(c, hire)) {
      reasons.push({ personId: c.personId, reason: "hard-identifier-mismatch" });
    } else if (c.personId && reviewed.has(c.personId)) {
      reasons.push({ personId: c.personId, reason: "operator-reviewed" });
    } else {
      reasons.push({ personId: c.personId, reason: "unresolved" });
      unresolved.push(c);
    }
  }
  return { proceed: candidates.length > 0 && unresolved.length === 0, unresolved, reasons };
}

export function formatPersonMatchCandidate(c: PersonMatchCandidate): string {
  return `${c.personId || "<no id>"} ${c.firstName} ${c.lastName}`.trim()
    + ` (NID ***${c.nationalIdLast4 || "????"}, DOB ${c.dobMonthDay || "?"})`;
}

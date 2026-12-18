import { datesWithinDays } from "../../shared/person-lookup/crm-search.js";

export const I9_HIRE_DATE_TOLERANCE_DAYS = 7;

export interface HireDateLookupCandidate {
  emplId: string;
  name: string;
  startDate?: string;
  effectiveDate?: string;
}

export type HireDateLookupOutcome =
  | {
      status: "found";
      emplId: string;
      matchedName: string;
      startDate: string;
    }
  | { status: "not-found"; candidateCount: number }
  | {
      status: "ambiguous";
      candidateCount: number;
      reason: "multiple-hire-date-matches" | "missing-hire-date";
    };

function uniqueByEmplId(
  candidates: HireDateLookupCandidate[],
): HireDateLookupCandidate[] {
  const seen = new Set<string>();
  const out: HireDateLookupCandidate[] = [];
  for (const c of candidates) {
    const id = c.emplId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(c);
  }
  return out;
}

function ucpathHireDate(c: HireDateLookupCandidate): string {
  return (c.startDate || c.effectiveDate || "").trim();
}

export function selectPersonLookupByHireDate(
  hireDate: string | undefined,
  results: readonly HireDateLookupCandidate[],
  toleranceDays: number = I9_HIRE_DATE_TOLERANCE_DAYS,
): HireDateLookupOutcome {
  const unique = uniqueByEmplId([...results]);
  if (unique.length === 0) {
    return { status: "not-found", candidateCount: 0 };
  }

  const i9Hire = hireDate?.trim() ?? "";
  if (!i9Hire) {
    return {
      status: "ambiguous",
      candidateCount: unique.length,
      reason: "missing-hire-date",
    };
  }

  const matched = unique.filter((c) => {
    const ucDate = ucpathHireDate(c);
    return ucDate.length > 0 && datesWithinDays(i9Hire, ucDate, toleranceDays);
  });

  if (matched.length === 1) {
    const hit = matched[0];
    return {
      status: "found",
      emplId: hit.emplId,
      matchedName: hit.name,
      startDate: ucpathHireDate(hit),
    };
  }
  if (matched.length === 0) {
    return { status: "not-found", candidateCount: unique.length };
  }
  return {
    status: "ambiguous",
    candidateCount: matched.length,
    reason: "multiple-hire-date-matches",
  };
}

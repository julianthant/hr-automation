import {
  classifyNameSimilarity,
  type NameSimilarityTier,
} from "@hr-automation/domain/matching/match";

export type ProcessEidNameSource = "lived" | "legal" | "none";

export interface ProcessEidNameVerdict {
  matched: boolean;
  tier: NameSimilarityTier;
  matchedAgainst: ProcessEidNameSource;
  label: string;
}

const TIER_RANK: Record<NameSimilarityTier, number> = {
  same: 2,
  similar: 1,
  different: 0,
};

const SOURCE_LABEL: Record<ProcessEidNameSource, string> = {
  lived: "Lived Name",
  legal: "Legal Name",
  none: "roster name",
};

export function verifyUcpathTransactionName(
  ucpathName: string,
  roster: { livedName: string; legalName?: string },
): ProcessEidNameVerdict {
  const candidates: Array<{ source: ProcessEidNameSource; value: string }> = [
    { source: "lived", value: roster.livedName },
    ...(roster.legalName ? [{ source: "legal" as const, value: roster.legalName }] : []),
  ];

  let best: ProcessEidNameVerdict = {
    matched: false,
    tier: "different",
    matchedAgainst: "none",
    label: "no roster name matched",
  };
  let bestRank = 0;
  for (const candidate of candidates) {
    if (!candidate.value.trim()) continue;
    const tier = classifyNameSimilarity(ucpathName, candidate.value);
    if (TIER_RANK[tier] <= bestRank) continue;
    bestRank = TIER_RANK[tier];
    best = {
      matched: true,
      tier,
      matchedAgainst: candidate.source,
      label: `${tier} as ${SOURCE_LABEL[candidate.source]}`,
    };
  }
  return best;
}

export function processEidNameMismatchMessage(opts: {
  transactionId: string;
  ucpathName: string;
  livedName: string;
  legalName?: string;
}): string {
  const rosterNames = opts.legalName && opts.legalName !== opts.livedName
    ? `"${opts.livedName}" (lived) / "${opts.legalName}" (legal)`
    : `"${opts.livedName}"`;
  return (
    `Transaction ${opts.transactionId} belongs to "${opts.ucpathName}" in UCPath, ` +
    `but the roster row lists ${rosterNames}. No EID was recorded — correct the ` +
    `transaction number or the name at the source.`
  );
}

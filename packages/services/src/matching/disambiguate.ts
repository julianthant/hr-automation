import { matchAgainstRoster, type RosterRow, type RosterMatchResult } from "@hr-automation/domain/matching/match";

export interface DisambiguatorInput {
  query: string;
  candidates: Array<{ eid: string; name: string; score: number }>;
}

export interface DisambiguatorResult {
  eid: string | null;
  confidence: number;
}

export interface MatchOptions {
  acceptThreshold?: number;
  disambiguateThreshold?: number;
  disambiguator?: (input: DisambiguatorInput) => Promise<DisambiguatorResult>;
}

export interface AsyncMatchResult {
  eid: string | null;
  confidence: number;
  source: "roster" | "llm";
  candidates: RosterMatchResult["candidates"];
}

export async function matchAgainstRosterAsync(
  query: string,
  roster: readonly RosterRow[],
  opts: MatchOptions = {},
): Promise<AsyncMatchResult> {
  const accept = opts.acceptThreshold ?? 0.85;
  const llmFloor = opts.disambiguateThreshold ?? 0.5;

  const ranked = matchAgainstRoster(roster, query);

  if (ranked.candidates.length === 0 || ranked.bestScore < llmFloor) {
    return {
      eid: null,
      confidence: 0,
      source: "roster",
      candidates: ranked.candidates,
    };
  }
  if (ranked.bestScore >= accept) {
    return {
      eid: ranked.candidates[0].eid,
      confidence: ranked.bestScore,
      source: "roster",
      candidates: ranked.candidates,
    };
  }

  const disambiguate = opts.disambiguator ?? (await loadDefaultDisambiguator());
  const top5 = ranked.candidates.slice(0, 5).map((c) => ({
    eid: c.eid,
    name: c.name,
    score: c.score,
  }));
  const result = await disambiguate({ query, candidates: top5 });
  return {
    eid: result.eid,
    confidence: result.confidence,
    source: result.eid ? "llm" : "roster",
    candidates: ranked.candidates,
  };
}

async function loadDefaultDisambiguator(): Promise<
  (input: DisambiguatorInput) => Promise<DisambiguatorResult>
> {
  const mod = await import("../ocr/disambiguate.js");
  return mod.disambiguateMatch;
}

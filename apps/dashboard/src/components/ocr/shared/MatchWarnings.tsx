import { cn } from "@/lib/utils";
import {
  formatMatchConfidencePercent,
  matchConfidenceBadgeClass,
  matchConfidenceTier,
} from "./match-confidence";

export function MatchConfidenceBadge({ confidence }: { confidence: number }) {
  const tier = matchConfidenceTier(confidence);
  return (
    <span
      title={`Automated match confidence: ${formatMatchConfidencePercent(confidence)}`}
      className={cn(
        "inline-flex w-fit shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider",
        matchConfidenceBadgeClass(tier),
      )}
    >
      Match confidence {formatMatchConfidencePercent(confidence)}
    </span>
  );
}

export interface MatchWarningsProps {
  matchState?: string;
  warnings?: string[];
  matchConfidence?: number;
}

export function MatchWarnings({ matchState, warnings, matchConfidence }: MatchWarningsProps) {
  const hasWarnings = matchState === "unresolved" || (warnings?.length ?? 0) > 0;
  const hasConfidence = typeof matchConfidence === "number";
  if (!hasWarnings && !hasConfidence) return null;

  return (
    <div className="flex flex-col gap-1.5">
      {hasConfidence && <MatchConfidenceBadge confidence={matchConfidence} />}
      {hasWarnings && (
        <div className="text-xs text-muted-foreground/80">
          {matchState === "unresolved" && <span className="mr-2">Could not resolve employee.</span>}
          {warnings?.map((w, i) => (
            <span key={i}>
              {i > 0 ? " · " : ""}
              {w}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export type MatchConfidenceTier = "high" | "medium" | "low";

const HIGH_CONFIDENCE_THRESHOLD = 0.6;
const LOW_CONFIDENCE_THRESHOLD = 0.4;

export function matchConfidenceTier(confidence: number): MatchConfidenceTier {
  if (!Number.isFinite(confidence)) return "low";
  if (confidence >= HIGH_CONFIDENCE_THRESHOLD) return "high";
  if (confidence >= LOW_CONFIDENCE_THRESHOLD) return "medium";
  return "low";
}

const TIER_BADGE_CLASS: Record<MatchConfidenceTier, string> = {
  high: "border-success/40 bg-success/10 text-success",
  medium: "border-warning/40 bg-warning/10 text-warning",
  low: "border-destructive/40 bg-destructive/10 text-destructive",
};

export function matchConfidenceBadgeClass(tier: MatchConfidenceTier): string {
  return TIER_BADGE_CLASS[tier];
}

const TIER_LABEL: Record<MatchConfidenceTier, string> = {
  high: "high",
  medium: "medium",
  low: "low",
};

export function matchConfidenceTierLabel(tier: MatchConfidenceTier): string {
  return TIER_LABEL[tier];
}

export function formatMatchConfidencePercent(confidence: number): string {
  const clamped = Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0;
  return `${Math.round(clamped * 100)}%`;
}

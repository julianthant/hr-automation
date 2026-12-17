import { getRunIdOr, type TrackerEntry } from "../jsonl.js";

export interface StepDurationEntry {
  timestamp: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  step?: string;
}

export function computeStepDurations(
  entries: StepDurationEntry[],
): Record<string, number> {
  if (entries.length === 0) return {};

  const sorted = [...entries].sort((a, b) =>
    a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0,
  );

  const durations: Record<string, number> = {};
  let currentStep: string | null = null;
  let currentStepStartMs: number | null = null;

  let workflowStartMs: number | null = null;
  let firstStepSeen = false;

  for (const e of sorted) {
    const tsMs = Date.parse(e.timestamp);
    if (Number.isNaN(tsMs)) continue;

    if (workflowStartMs === null && e.status !== "pending") workflowStartMs = tsMs;

    const isTerminal = e.status === "done" || e.status === "failed" || e.status === "skipped";
    const nextStep = isTerminal ? null : e.step ?? null;

    if (currentStep && currentStep !== nextStep && currentStepStartMs !== null) {
      const delta = tsMs - currentStepStartMs;
      if (delta >= 0) {

        durations[currentStep] = (durations[currentStep] ?? 0) + delta;
      }
    }

    if (nextStep !== currentStep) {
      currentStep = nextStep;
      if (nextStep && !firstStepSeen) {

        currentStepStartMs = workflowStartMs ?? tsMs;
        firstStepSeen = true;
      } else {
        currentStepStartMs = nextStep ? tsMs : null;
      }
    }
  }

  return durations;
}

export interface RunTimeline {

  ordinal: number;

  earliestTrackerTs: string;

  latestTrackerTs: string;
}

export function pickEarlier(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

export function pickLater(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

export function buildRunTimelines(
  entries: Array<Pick<TrackerEntry, "runId" | "id" | "timestamp"> & { status?: string }>,
): Map<string, RunTimeline> {

  const spans = new Map<
    string,
    { earliestWorkTs: string | null; earliestAnyTs: string; latestTs: string }
  >();
  for (const e of entries) {
    const rid = getRunIdOr(e);
    const isWork = e.status !== "pending";
    const prev = spans.get(rid);
    if (!prev) {
      spans.set(rid, {
        earliestWorkTs: isWork ? e.timestamp : null,
        earliestAnyTs: e.timestamp,
        latestTs: e.timestamp,
      });
    } else {
      if (isWork && (prev.earliestWorkTs === null || e.timestamp < prev.earliestWorkTs)) {
        prev.earliestWorkTs = e.timestamp;
      }
      if (e.timestamp < prev.earliestAnyTs) prev.earliestAnyTs = e.timestamp;
      if (e.timestamp > prev.latestTs) prev.latestTs = e.timestamp;
    }
  }

  const spansFlat = new Map<string, { earliestTs: string; latestTs: string }>();
  for (const [rid, s] of spans) {
    spansFlat.set(rid, {
      earliestTs: s.earliestWorkTs ?? s.earliestAnyTs,
      latestTs: s.latestTs,
    });
  }

  const sorted = [...spansFlat.entries()].sort(([ra, sa], [rb, sb]) =>
    sa.earliestTs < sb.earliestTs ? -1 :
    sa.earliestTs > sb.earliestTs ? 1 :
    ra.localeCompare(rb),
  );
  const out = new Map<string, RunTimeline>();
  sorted.forEach(([rid, span], i) => {
    out.set(rid, {
      ordinal: i + 1,
      earliestTrackerTs: span.earliestTs,
      latestTrackerTs: span.latestTs,
    });
  });
  return out;
}

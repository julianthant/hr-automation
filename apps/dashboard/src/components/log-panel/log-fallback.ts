import type { CollapsedLogEntry } from "@/components/hooks/useLogs";
import type { TrackerEntry } from "@/components/shared/types";

function fallbackLevel(status: TrackerEntry["status"]): CollapsedLogEntry["level"] {
  if (status === "failed") return "error";
  if (status === "done") return "success";
  if (status === "skipped") return "warn";
  return "step";
}

function humanizeStep(step: string): string {
  const known: Record<string, string> = {
    "ocr-prep": "Preparing OCR",
    "preparing": "Preparing OCR",
    "loading-roster": "Loading roster",
    "awaiting-approval": "Awaiting review",
    "awaiting-review": "Awaiting review",
    "person-lookup": "Looking up person",
    "verification": "Verifying",
    "approved": "Approved",
    "discarded": "Discarded",
    "cancelled": "Cancelled",
  };
  if (known[step]) return known[step];
  return step
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export function describeTrackerPhase(
  status: TrackerEntry["status"],
  step: string | undefined,
): string {
  if (status === "failed" && step === "cancelled") return "Cancelled";
  if (status === "failed" && step === "discarded") return "Discarded";
  if (status === "failed") return step ? `Failed at ${humanizeStep(step)}` : "Failed";
  if (status === "done") return "Done";
  if (status === "skipped") return "Skipped";
  if (status === "pending") return "Queued";
  if (!step) return "Running…";
  if (step === "ocr-prep" || step === "preparing") return "Preparing OCR…";
  if (step === "awaiting-approval" || step === "awaiting-review") return "Awaiting review";
  return `Running: ${humanizeStep(step)}`;
}

function describeCoordinatorPhase(data: Record<string, string>): string | null {
  const ocrStatus = data.ocrStatus;
  const ocrStep = data.ocrStep;
  if (!ocrStatus && !ocrStep) return null;
  switch (ocrStatus) {
    case "preparing":
      return "Preparing OCR…";
    case "running":
      return "Preparing OCR…";
    case "awaiting-review":
      return "Awaiting review";
    case "approved":
      return "Approved — fanning out";
    case "discarded":
      return "Discarded";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "OCR failed";
    default:
      return ocrStep ? humanizeStep(ocrStep) : null;
  }
}

export function deriveTrackerFallbackLog(
  entry: TrackerEntry | null,
  activeRunId: string | null,
): CollapsedLogEntry | null {
  if (!entry) return null;
  const status = entry.status;
  const coordinatorPhase = entry.data ? describeCoordinatorPhase(entry.data) : null;
  const phase = coordinatorPhase ?? describeTrackerPhase(status, entry.step);
  const suffix = entry.error ? ` — ${entry.error}` : "";
  return {
    workflow: entry.workflow,
    itemId: entry.id,
    runId: activeRunId ?? entry.runId,
    level: fallbackLevel(status),
    message: `${phase}${suffix}`,
    ts: entry.timestamp,
    count: 1,
  };
}

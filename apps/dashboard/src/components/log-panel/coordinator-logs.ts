import type { CollapsedLogEntry } from "@/components/hooks/useLogs";
import type { LogEntry, TrackerEntry } from "@/components/shared/types";
import { isTerminalMemberStatus, rollupOperationStatus } from "@hr-automation/domain/operation-status";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";

export { isTerminalMemberStatus };

const OPERATION_COORDINATOR_WORKFLOWS = new Set([
  "oath-signature",
  "emergency-contact",
  "onbase",
  "i9-check",
]);

export function isOperationCoordinatorWorkflow(workflow: string | undefined): boolean {
  return workflow !== undefined && OPERATION_COORDINATOR_WORKFLOWS.has(workflow);
}

export function isOperationCoordinatorRow(entry: TrackerEntry): boolean {
  return resolveRowArchetype(entry) === "operation";
}

export function operationCoordinatorEffectiveStatus(
  entry: TrackerEntry,
  childEntries: readonly TrackerEntry[],
): TrackerEntry["status"] {
  if (!isOperationCoordinatorRow(entry)) return entry.status;
  return rollupOperationStatus(
    entry.status,
    childEntries.map((child) => child.status),
  );
}

export const OPERATION_PIPELINE_STEPS = ["prepare", "review", "fan-out"] as const;

export const OPERATION_INPUT_RUN_PIPELINE_STEPS = ["dispatch", "fan-out"] as const;

function hasOcrPhase(entry: TrackerEntry): boolean {
  return Boolean(entry.data?.ocrRunId || entry.data?.ocrStatus);
}

export function computeOperationPipelineView(
  entry: TrackerEntry,
  childEntries: readonly TrackerEntry[],
): { steps: string[]; currentStep: string | null; status: string } {
  const effective = operationCoordinatorEffectiveStatus(entry, childEntries);

  if (!hasOcrPhase(entry)) {
    const steps: string[] = [...OPERATION_INPUT_RUN_PIPELINE_STEPS];
    const stage: "dispatch" | "fan-out" = childEntries.length > 0 ? "fan-out" : "dispatch";
    if (effective === "done") return { steps, currentStep: "fan-out", status: "done" };
    if (effective === "failed") return { steps, currentStep: stage, status: "failed" };
    return { steps, currentStep: stage, status: "running" };
  }

  const steps: string[] = [...OPERATION_PIPELINE_STEPS];
  const ocrStatus = entry.data?.ocrStatus;

  let stage: "prepare" | "review" | "fan-out" = "prepare";
  if (ocrStatus === "approved" || entry.step === "approved") stage = "fan-out";
  else if (ocrStatus === "awaiting-review") stage = "review";

  if (effective === "done") return { steps, currentStep: "fan-out", status: "done" };
  if (effective === "failed") return { steps, currentStep: stage, status: "failed" };
  return { steps, currentStep: stage, status: "running" };
}

export type CoordinatorLogSource = "coordinator" | "ocr" | "member";

export interface CoordinatorLogLine extends CollapsedLogEntry {
  source: CoordinatorLogSource;
}

export const COORDINATOR_LOG_SOURCE_LABEL: Record<CoordinatorLogSource, string> = {
  coordinator: "Operation",
  ocr: "OCR",
  member: "Member",
};

const OCR_KEY_EVENTS = new Set<string>([
  "step:start",
  "step:done",
  "ocr:awaiting-approval",
  "ocr:review-complete",
  "run:terminal",
]);

function logEventName(entry: LogEntry): string | undefined {
  const value = (entry as { event?: unknown }).event;
  return typeof value === "string" ? value : undefined;
}

export function selectKeyOcrLogLines(ocrLogs: readonly CollapsedLogEntry[]): CollapsedLogEntry[] {
  return ocrLogs.filter((entry) => {
    const event = logEventName(entry);
    return event !== undefined && OCR_KEY_EVENTS.has(event);
  });
}

export function buildMemberSummaryLines(
  memberEntries: readonly TrackerEntry[],
  resolveTitle: (entry: TrackerEntry) => string,
): CoordinatorLogLine[] {
  return memberEntries.map((member) => {
    const title = resolveTitle(member) || member.id;
    const status = member.status;
    return {
      workflow: member.workflow,
      itemId: member.id,
      ...(member.runId ? { runId: member.runId } : {}),
      level: memberStatusLevel(status),
      message: `${title} → ${status}`,
      ts: member.timestamp,
      count: 1,
      source: "member" as const,
    };
  });
}

function memberStatusLevel(status: TrackerEntry["status"]): CollapsedLogEntry["level"] {
  if (status === "failed") return "error";
  if (status === "done") return "success";
  if (status === "running") return "step";
  if (status === "skipped") return "warn";
  return "waiting";
}

function tag(entry: CollapsedLogEntry, source: CoordinatorLogSource): CoordinatorLogLine {
  return { ...entry, source };
}

export function mergeCoordinatorLogs(
  coordinatorLogs: readonly CollapsedLogEntry[],
  ocrLogs: readonly CollapsedLogEntry[],
  memberLines: readonly CoordinatorLogLine[],
): CoordinatorLogLine[] {
  const tagged: CoordinatorLogLine[] = [
    ...coordinatorLogs.map((e) => tag(e, "coordinator")),
    ...selectKeyOcrLogLines(ocrLogs).map((e) => tag(e, "ocr")),
    ...memberLines,
  ];

  const sourceRank: Record<CoordinatorLogSource, number> = { coordinator: 0, ocr: 1, member: 2 };
  const withIndex = tagged.map((entry, index) => ({ entry, index }));
  withIndex.sort((a, b) => {
    const ta = a.entry.ts ?? "";
    const tb = b.entry.ts ?? "";
    if (ta !== tb) return ta < tb ? -1 : 1;
    const ra = sourceRank[a.entry.source];
    const rb = sourceRank[b.entry.source];
    if (ra !== rb) return ra - rb;
    return a.index - b.index;
  });

  const seen = new Set<string>();
  const out: CoordinatorLogLine[] = [];
  for (const { entry } of withIndex) {
    const key = JSON.stringify([entry.source, entry.ts ?? "", entry.message]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

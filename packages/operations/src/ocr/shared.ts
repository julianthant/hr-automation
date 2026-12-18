import type { TrackerEntry } from "@hr-automation/tracker/jsonl";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { parseParallelWorkers } from "@hr-automation/contracts/run-options";

const WORKFLOW = "ocr";
const SESSION_LOOKBACK_DAYS = 7;

export const OPERATION_COORDINATOR_WORKFLOWS = new Set([
  "oath-signature",
  "emergency-contact",
  "onbase",
  "i9-check",
]);

export function isOperationCoordinatorWorkflow(workflow: string | undefined): boolean {
  return workflow !== undefined && OPERATION_COORDINATOR_WORKFLOWS.has(workflow);
}

function walkOcrJsonl(
  sessionId: string,
  trackerDir: string | undefined,
  predicate: (e: TrackerEntry) => boolean,
  runId?: string,
): TrackerEntry | undefined {
  return (
    findLatestEntryForPredicate({
      workflow: WORKFLOW,
      ...(trackerDir !== undefined ? { trackerDir } : {}),
      lookbackDays: SESSION_LOOKBACK_DAYS,
      predicate: (e) => e.id === sessionId && (runId === undefined || e.runId === runId) && predicate(e),
    }) ?? undefined
  );
}

export function readFormType(sessionId: string, trackerDir: string | undefined, runId?: string): string | null {
  const e = walkOcrJsonl(sessionId, trackerDir, (row) => typeof row.data?.formType === "string", runId);
  return e ? (e.data!.formType) : null;
}

export function readParentRunId(sessionId: string, trackerDir: string | undefined, runId?: string): string | undefined {
  const e = walkOcrJsonl(
    sessionId,
    trackerDir,
    (row) => typeof row.parentRunId === "string" && row.parentRunId.length > 0,
    runId,
  );
  return e?.parentRunId;
}

export function readOperationWorkflow(sessionId: string, trackerDir: string | undefined, runId?: string): string | undefined {
  const e = walkOcrJsonl(
    sessionId,
    trackerDir,
    (row) => typeof row.data?.operationWorkflow === "string" && row.data.operationWorkflow.length > 0,
    runId,
  );
  const value = e?.data?.operationWorkflow;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function readDryRun(sessionId: string, trackerDir: string | undefined, runId?: string): boolean {
  const e = walkOcrJsonl(sessionId, trackerDir, (row) => {
    const v = row.data?.dryRun;
    return v === "true" || v === "1";
  }, runId);
  return e !== undefined;
}

export function readParallelWorkers(sessionId: string, trackerDir: string | undefined, runId?: string): number | undefined {
  const e = walkOcrJsonl(
    sessionId,
    trackerDir,
    (row) => row.data?.parallelWorkers !== undefined && row.data.parallelWorkers !== "",
    runId,
  );
  const raw = e?.data?.parallelWorkers;
  if (raw === undefined) return undefined;
  try {
    return parseParallelWorkers(raw);
  } catch {
    return undefined;
  }
}

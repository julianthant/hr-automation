import { emitTrackerRow, type StampedData, type TrackerRowEmission } from "@hr-automation/tracker/jsonl";
import { flattenForData } from "./tracker-data.js";

export interface OcrReviewSnapshotParent {
  parentRunId?: string;
  parentSubject?: string;
}

export interface BuildOcrReviewSnapshotDataArgs {
  base: Record<string, unknown>;
  sessionId: string;
  records: unknown[];
  parent?: OcrReviewSnapshotParent;
  displayName?: string;
}

export function buildOcrReviewSnapshotData(args: BuildOcrReviewSnapshotDataArgs): StampedData {
  const { base, sessionId, records, parent, displayName } = args;
  const parentSubject = parent?.parentSubject;
  const flat = flattenForData({
    ...base,
    records,
    mode: "prepare",
    archetype: "preview",
    __id: sessionId,
    __name: displayName ?? parentSubject ?? "OCR",
    ...(parentSubject ? { parentSubject } : {}),
  });
  return flat as StampedData;
}

export interface EmitOcrReviewSnapshotArgs extends BuildOcrReviewSnapshotDataArgs {
  runId: string;
  status: TrackerRowEmission["status"];
  step: string;
  trackerDir?: string;
  emit?: (entry: TrackerRowEmission) => void;
  error?: string;
}

export function emitOcrReviewSnapshot(args: EmitOcrReviewSnapshotArgs): void {
  const { runId, status, step, trackerDir, error } = args;
  const data = buildOcrReviewSnapshotData(args);
  const emit = args.emit ?? ((e: TrackerRowEmission) => emitTrackerRow(e, trackerDir));
  emit({
    workflow: "ocr",
    timestamp: new Date().toISOString(),
    id: args.sessionId,
    runId,
    ...(args.parent?.parentRunId ? { parentRunId: args.parent.parentRunId } : {}),
    status,
    step,
    data,
    ...(error ? { error } : {}),
  });
}

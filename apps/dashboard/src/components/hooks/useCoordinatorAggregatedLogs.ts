import { useMemo } from "react";
import type { CollapsedLogEntry } from "./useLogs";
import { useLogs } from "./useLogs";
import type { TrackerEntry } from "@/components/shared/types";
import { resolveEntryName } from "@/components/shared/entry-display";
import {
  buildMemberSummaryLines,
  isOperationCoordinatorWorkflow,
  mergeCoordinatorLogs,
  type CoordinatorLogLine,
} from "../log-panel/coordinator-logs";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";

export function useCoordinatorAggregatedLogs(args: {
  entry: TrackerEntry | null;
  coordinatorLogs: CollapsedLogEntry[];
  childEntries: TrackerEntry[];
  date: string;
}): { active: boolean; logs: CoordinatorLogLine[] } {
  const { entry, coordinatorLogs, childEntries, date } = args;

  const isOcrCoordinator = Boolean(
    entry && isOperationCoordinatorWorkflow(entry.workflow) && entry.data?.ocrRunId,
  );
  const isInputRunCoordinator = Boolean(
    entry && resolveRowArchetype(entry) === "operation" && !entry.data?.ocrRunId,
  );
  const isCoordinator = isOcrCoordinator || isInputRunCoordinator;
  const ocrRunId = isOcrCoordinator ? entry!.data!.ocrRunId ?? null : null;
  const ocrSessionId = isOcrCoordinator
    ? entry!.data!.ocrSessionId ?? entry!.data!.sessionId ?? null
    : null;

  const { logs: ocrLogs } = useLogs("ocr", ocrSessionId, ocrRunId, date);

  const memberLines = useMemo(
    () => buildMemberSummaryLines(childEntries, (m) => resolveEntryName(m)),
    [childEntries],
  );

  const merged = useMemo(
    () => mergeCoordinatorLogs(coordinatorLogs, ocrLogs, memberLines),
    [coordinatorLogs, ocrLogs, memberLines],
  );

  return { active: isCoordinator, logs: merged };
}

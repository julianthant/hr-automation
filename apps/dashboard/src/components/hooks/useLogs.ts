import { useMemo } from "react";
import type { LogEntry } from "@/components/shared/types";
import { useSseHistoryStream } from "./useSseHistoryStream";

export interface CollapsedLogEntry extends LogEntry {
  count: number;
}

export const RAW_LOGS_CAP = 5000;

export function capLogWindow(logs: LogEntry[]): LogEntry[] {
  if (logs.length <= RAW_LOGS_CAP) return logs;
  return logs.slice(logs.length - RAW_LOGS_CAP);
}

export function appendCappedLogs(prev: LogEntry[], next: LogEntry[]): LogEntry[] {
  return capLogWindow([...prev, ...next]);
}

export function useLogs(
  workflow: string,
  itemId: string | null,
  runId: string | null,
  date: string,
): { logs: CollapsedLogEntry[]; loading: boolean; disconnected?: boolean } {
  const { entries: rawLogs, loading, disconnected } = useSseHistoryStream<LogEntry>("logs", {
    workflow,
    itemId,
    runId,
    date,
  }, {
    replaceFn: capLogWindow,
    appendFn: appendCappedLogs,
  });

  const collapsed = useMemo(() => {
    const out: CollapsedLogEntry[] = [];
    for (const log of rawLogs) {
      const prev = out[out.length - 1];
      if (prev && prev.message === log.message) {
        prev.count++;
      } else {
        out.push({ ...log, count: 1 });
      }
    }
    return out;
  }, [rawLogs]);

  return { logs: collapsed, loading, disconnected };
}

import type { RegisteredWorkflow } from "./kernel/types.js";
import { buildPendingTrackerData } from "./pending-data.js";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl";

export function buildBatchPreEmitPending<TData>(opts: {
  workflow: RegisteredWorkflow<TData, readonly string[]>;
  buildPendingData: (item: TData, runId: string) => Record<string, string>;
  deriveId?: (item: TData, runId: string) => string;
  trackerDir?: string;
}): (item: unknown, runId: string) => void {
  const now = new Date().toISOString();
  return (item: unknown, runId: string) => {
    let typed: TData;
    try {
      typed = opts.workflow.config.schema.parse(item);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `validation error in buildBatchPreEmitPending (workflow=${opts.workflow.config.name}, runId=${runId}): ${msg}`,
        { cause: err },
      );
    }
    const id = opts.deriveId?.(typed, runId) ?? runId;
    const data = buildPendingTrackerData({
      workflow: opts.workflow,
      input: typed,
      extraData: opts.buildPendingData(typed, runId),
      nameIdStamp: "omit",
      runId,
      at: new Date(now),
    });
    emitTrackerRow(
      {
        workflow: opts.workflow.config.name,
        timestamp: now,
        id,
        runId,
        status: "pending",
        data,
      },
      opts.trackerDir,
    );
  };
}

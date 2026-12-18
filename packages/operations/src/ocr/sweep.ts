import { emitTrackerRow, readLatestTrackerEntriesByRunKey } from "@hr-automation/tracker/jsonl";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";

const WORKFLOW = "ocr";

export function sweepStuckOcrRows(trackerDir: string): void {
  const latestById = readLatestTrackerEntriesByRunKey(WORKFLOW, trackerDir);
  for (const e of latestById.values()) {
    if (e.status === "running" && e.step === "awaiting-approval") continue;
    if (e.status === "pending" || e.status === "running") {
      const archetype = resolveRowArchetype(e);
      emitTrackerRow(
        {
          workflow: WORKFLOW,
          timestamp: new Date().toISOString(),
          id: e.id,
          ...(e.runId ? { runId: e.runId } : {}),
          ...(e.parentRunId ? { parentRunId: e.parentRunId } : {}),
          status: "failed",
          ...(e.step ? { step: e.step } : {}),
          error: "Dashboard restarted while OCR was in progress — please re-upload",
          data: { ...(e.data ?? {}), archetype },
        },
        trackerDir,
      );
    }
  }
}

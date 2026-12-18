import { DEFAULT_DIR } from "@hr-automation/tracker/jsonl";
import { readFailedEntriesForScan } from "@hr-automation/tracker/state/queries";
import type { Database } from "@hr-automation/platform/sqlite";
import { log } from "@hr-automation/tracker/log";
import { scanOrphanedQueueItems as recover } from "@hr-automation/runtime/orphan-recovery";
import { loadWorkflow } from "@hr-automation/workflows/catalog";
import { detectFailurePattern } from "./alerts/failure-detector.js";
import { notify } from "./alerts/notify.js";

export const scanOrphanedQueueItems = recover.bind(null, loadWorkflow);

const failureAlertCooldown = new Map<string, number>();

export function __resetFailureAlertCooldown(): void {
  failureAlertCooldown.clear();
}

export async function scanFailurePatterns(
  stateDb: Database | null = null,
  projectionReady = false,
  dir = DEFAULT_DIR,
): Promise<void> {
  try {
    const all = readFailedEntriesForScan(stateDb, projectionReady, dir);
    const patterns = detectFailurePattern(all, {
      cooldownState: failureAlertCooldown,
    });
    for (const p of patterns) {
      const windowMin = Math.round((Date.parse(p.lastTs) - Date.parse(p.firstTs)) / 60_000) || 1;
      const msg = `${p.workflow}: ${p.count}x ${p.error} in ${windowMin}m`;
      log.warn(`failure pattern detected - ${msg}`);
      void notify("HR automation: failures", msg);
    }
  } catch (err) {
    log.warn(`scanFailurePatterns skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}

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

/**
 * Test helper - clears the cooldown map so tests can re-run scans without
 * state bleed. Not part of the public API.
 */
export function __resetFailureAlertCooldown(): void {
  failureAlertCooldown.clear();
}

/**
 * Scan the current day's tracker entries across all known workflows for
 * repeated-failure patterns. Fires macOS notifications + log.warn for any
 * pattern that crosses the threshold and isn't in cooldown. Best-effort -
 * a notification failure never stalls the SSE poll cycle.
 *
 * Pulled out of the `/events` handler so it can be smoke-tested in isolation.
 *
 * @param stateDb  - Live SQLite handle from `createDashboardServer` (or null
 *   when called from tests / paths without a projection). When non-null and
 *   `projectionReady` is true the SQLite fast-path is used; otherwise falls
 *   back to the JSONL `readEntries` scan.
 * @param projectionReady - Mirror of `deps.projectionReady` from the server
 *   startup. Keeps the same dual-path gate used everywhere else in the module.
 * @param dir - Tracker dir (default `.tracker`).
 */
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
      // Don't block the poll cycle waiting for osascript - fire-and-forget.
      void notify("HR automation: failures", msg);
    }
  } catch (err) {
    // Best-effort - never crash the poll cycle.
    log.warn(`scanFailurePatterns skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}

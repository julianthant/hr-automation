import {
  cleanOldTrackerFiles,
  dateLocal,
} from "../jsonl.js";
import { resumeRecoverableOcrApprovals, sweepStuckOcrRows } from "./ocr/index.js";
import { sweepStuckOathUploadRows } from "./oath-upload/http.js";
import { openStateDb } from "../state/db.js";
import { rebuildProjectionForAllDates } from "../state/rebuild.js";
import { startDependencyScheduler } from "../tasks/scheduler.js";
import { sweepOrphanUploadDirs } from "../../scripts/ops/clean-tracker.js";
import { sweepStaleRunScreenshots } from "../state/screenshot-sweep.js";
import { PATHS } from "../../config.js";
import { log } from "../../utils/log.js";
import { errorMessage } from "../../utils/errors.js";
import { captureStore } from "./capture-state.js";
import {
  scanFailurePatterns,
  scanOrphanedQueueItems,
} from "./sweeps.js";
import { runRowLifecycleDebugSweep } from "../row-lifecycle-debug.js";
import { readOperatorSettingsFileState } from "../settings/store.js";

interface MaintenanceOptions {
  dir: string;
  repoRoot: string;
  cleanMaxAgeDays?: number;
  screenshotsDir?: string;
  noClean?: boolean;
}

function prune(opts: MaintenanceOptions, workflowMutationsAllowed: () => boolean) {
  const { dir } = opts;
  try {
    const maxAge = opts.cleanMaxAgeDays ?? 30;
    const deleted = cleanOldTrackerFiles(maxAge, dir);
    if (deleted > 0) {
      log.step(`Pruned ${deleted} tracker file${deleted === 1 ? "" : "s"} older than ${maxAge} days`);
    }
  } catch (err) {
    log.step(`Tracker startup prune skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
  runScreenshotSweep(dir, opts.screenshotsDir);
  if (workflowMutationsAllowed()) {
    try {
      sweepStuckOcrRows(dir);
    } catch (err) {
      log.step(`OCR sweep skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      sweepStuckOathUploadRows(dir);
    } catch (err) {
      log.step(`oath-upload sweep skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    log.warn("Configuration fault: workflow recovery sweeps are paused");
  }
  void sweepOrphanUploadDirs(dir).then((removed) => {
    if (removed > 0) {
      log.step(`Removed ${removed} orphan upload dir${removed === 1 ? "" : "s"} from ${dir}/uploads`);
    }
  }).catch((err) => {
    log.step(`Orphan upload-dir sweep skipped: ${err instanceof Error ? err.message : String(err)}`);
  });
}

export function prepareTracker(opts: MaintenanceOptions) {
  const { dir, repoRoot } = opts;
  const workflowMutationsAllowed = (): boolean =>
    readOperatorSettingsFileState(repoRoot).state !== "fault";

  if (!opts.noClean) prune(opts, workflowMutationsAllowed);
  let projectionReady = false;
  const stateDb = openStateDb(dir);
  try {

    rebuildProjectionForAllDates(stateDb, { dir, includeDates: [dateLocal()] });
    projectionReady = true;
  } catch (err) {
    log.warn(`SQLite projection startup skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (workflowMutationsAllowed()) {
    void resumeRecoverableOcrApprovals(dir)
      .then((count) => {
        if (count > 0) log.step(`Resumed ${count} durable OCR approval${count === 1 ? "" : "s"}`);
      })
      .catch((error) => {
        log.error(`Durable OCR approval recovery failed: ${errorMessage(error)}`);
      });
  }

  return {
    stateDb, projectionReady,
    startMaintenance: () => startMaintenance(opts, stateDb, projectionReady, workflowMutationsAllowed),
  };
}

function runScreenshotSweep(dir: string, screenshotsDir: string | undefined): void {
  try {
    const result = sweepStaleRunScreenshots(dir, screenshotsDir ?? PATHS.screenshotDir);
    const total =
      result.terminalRunFilesDeleted + result.orphanFilesDeleted;
    if (total > 0) {
      log.step(
        `Screenshot sweep: pruned ${result.terminalRunFilesDeleted} terminal-run + ${result.orphanFilesDeleted} orphan PNG${total === 1 ? "" : "s"}`,
      );
    }
  } catch (err) {
    log.warn(`Screenshot sweep skipped: ${errorMessage(err)}`);
  }
}

function startMaintenance(
  opts: MaintenanceOptions, stateDb: ReturnType<typeof openStateDb>,
  projectionReady: boolean, workflowMutationsAllowed: () => boolean,
) {
  const { dir } = opts;
  const sweepInterval = setInterval(() => {
    void scanFailurePatterns(stateDb, projectionReady, dir);
    if (workflowMutationsAllowed()) {
      void scanOrphanedQueueItems(dir);
      void resumeRecoverableOcrApprovals(dir).catch((error) => {
        log.error(`Durable OCR approval recovery sweep failed: ${errorMessage(error)}`);
      });
    }
    captureStore.sweepExpired();
  }, 15_000);
  sweepInterval.unref();
  const screenshotSweepInterval = setInterval(() => {
    runScreenshotSweep(dir, opts.screenshotsDir);
  }, 6 * 60 * 60 * 1000);
  screenshotSweepInterval.unref();

  const rowLifecycleDebugInterval = setInterval(() => {
    runRowLifecycleDebugSweep(dir);
  }, 60_000);
  rowLifecycleDebugInterval.unref();
  const dependencyScheduler = startDependencyScheduler({
    trackerDir: dir,
    intervalMs: 1000,
    canRun: workflowMutationsAllowed,
    onError: (err) => log.warn(`[tasks] dependency scheduler tick failed: ${errorMessage(err)}`),
  });
  return (): void => {
    clearInterval(sweepInterval);
    clearInterval(screenshotSweepInterval);
    clearInterval(rowLifecycleDebugInterval);
    dependencyScheduler.stop();
  };
}

import {
  cleanOldTrackerFiles,
  dateLocal,
} from "../jsonl.js";
import { openStateDb } from "../state/db.js";
import { rebuildProjectionForAllDates } from "../state/rebuild.js";
import { sweepOrphanUploadDirs } from "../files/upload-sweep.js";
import { sweepStaleRunScreenshots } from "../state/screenshot-sweep.js";
import { defaultScreenshotsDir } from "../paths.js";
import { log } from "../log.js";
import { runRowLifecycleDebugSweep } from "../row-lifecycle-debug.js";
import { readOperatorSettingsFileState } from "../settings/store.js";

interface MaintenanceOptions {
  dir: string;
  repoRoot: string;
  cleanMaxAgeDays?: number;
  screenshotsDir?: string;
  noClean?: boolean;
}

interface MaintenanceServices {
  sweepStuckOcrRows(dir: string): void;
  sweepStuckOathUploadRows(dir: string): void;
  resumeRecoverableOcrApprovals(dir: string): Promise<number>;
  scanFailurePatterns(db: ReturnType<typeof openStateDb>, ready: boolean, dir: string): Promise<void>;
  scanOrphanedQueueItems(dir: string): Promise<void>;
  sweepExpired(): void;
  startDependencyScheduler(options: {
    trackerDir: string; intervalMs: number; canRun(): boolean; onError(error: unknown): void;
  }): { stop(): void };
  errorMessage(error: unknown): string;
}

function prune(opts: MaintenanceOptions, services: MaintenanceServices, workflowMutationsAllowed: () => boolean) {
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
  runScreenshotSweep(services, dir, opts.screenshotsDir);
  if (workflowMutationsAllowed()) {
    try {
      services.sweepStuckOcrRows(dir);
    } catch (err) {
      log.step(`OCR sweep skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      services.sweepStuckOathUploadRows(dir);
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

export function prepareTracker(opts: MaintenanceOptions, services: MaintenanceServices) {
  const { dir, repoRoot } = opts;
  const workflowMutationsAllowed = (): boolean =>
    readOperatorSettingsFileState(repoRoot).state !== "fault";

  if (!opts.noClean) prune(opts, services, workflowMutationsAllowed);
  let projectionReady = false;
  const stateDb = openStateDb(dir);
  try {

    rebuildProjectionForAllDates(stateDb, { dir, includeDates: [dateLocal()] });
    projectionReady = true;
  } catch (err) {
    log.warn(`SQLite projection startup skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (workflowMutationsAllowed()) {
    void services.resumeRecoverableOcrApprovals(dir)
      .then((count) => {
        if (count > 0) log.step(`Resumed ${count} durable OCR approval${count === 1 ? "" : "s"}`);
      })
      .catch((error) => {
        log.error(`Durable OCR approval recovery failed: ${services.errorMessage(error)}`);
      });
  }

  return {
    stateDb, projectionReady,
    startMaintenance: () => startMaintenance(opts, services, projectionReady, workflowMutationsAllowed),
  };
}

function runScreenshotSweep(services: MaintenanceServices, dir: string, screenshotsDir: string | undefined): void {
  try {
    const result = sweepStaleRunScreenshots(dir, screenshotsDir ?? defaultScreenshotsDir);
    const total =
      result.terminalRunFilesDeleted + result.orphanFilesDeleted;
    if (total > 0) {
      log.step(
        `Screenshot sweep: pruned ${result.terminalRunFilesDeleted} terminal-run + ${result.orphanFilesDeleted} orphan PNG${total === 1 ? "" : "s"}`,
      );
    }
  } catch (err) {
    log.warn(`Screenshot sweep skipped: ${services.errorMessage(err)}`);
  }
}

function startMaintenance(
  opts: MaintenanceOptions, services: MaintenanceServices,
  projectionReady: boolean, workflowMutationsAllowed: () => boolean,
) {
  const { dir } = opts;
  const sweepInterval = setInterval(() => {
    try {
      void services.scanFailurePatterns(openStateDb(dir), projectionReady, dir);
    } catch (error) {
      log.warn("Failure scan skipped: " + services.errorMessage(error));
    }
    if (workflowMutationsAllowed()) {
      void services.scanOrphanedQueueItems(dir);
      void services.resumeRecoverableOcrApprovals(dir).catch((error) => {
        log.error(`Durable OCR approval recovery sweep failed: ${services.errorMessage(error)}`);
      });
    }
    services.sweepExpired();
  }, 15_000);
  sweepInterval.unref();
  const screenshotSweepInterval = setInterval(() => {
    runScreenshotSweep(services, dir, opts.screenshotsDir);
  }, 6 * 60 * 60 * 1000);
  screenshotSweepInterval.unref();

  const rowLifecycleDebugInterval = setInterval(() => {
    runRowLifecycleDebugSweep(dir);
  }, 60_000);
  rowLifecycleDebugInterval.unref();
  const dependencyScheduler = services.startDependencyScheduler({
    trackerDir: dir,
    intervalMs: 1000,
    canRun: workflowMutationsAllowed,
    onError: (err) => log.warn(`[tasks] dependency scheduler tick failed: ${services.errorMessage(err)}`),
  });
  let stopped = false;
  return (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(sweepInterval);
    clearInterval(screenshotSweepInterval);
    clearInterval(rowLifecycleDebugInterval);
    dependencyScheduler.stop();
  };
}

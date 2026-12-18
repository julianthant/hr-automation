import { parseArgs as parseNodeArgs } from "node:util";

import {
  cleanOldTrackerFiles,
  cleanOldSessionFiles,
  cleanOldDaemonLogs,
  cleanOldScreenshots,
  dateLocal,
  DEFAULT_DIR,
} from "@hr-automation/tracker/jsonl";
import { pruneStateDb } from "@hr-automation/tracker/state/cleanup";
import { sweepOrphanUploadDirs } from "@hr-automation/tracker/files/upload-sweep";
import { PATHS } from "@hr-automation/services/config";
import { log } from "@hr-automation/tracker/log";
import { isMainModule } from "../main-module.js";

export const DEFAULT_SCREENSHOTS_DIR = PATHS.screenshotDir;

interface Args {
  days: number;
  dir: string;
  screenshotsDir: string;
  cleanTracker: boolean;
  cleanScreenshots: boolean;
}

function parseArgs(argv: string[]): Args {
  let parsedArgs: ReturnType<typeof parseNodeArgs>;
  try {
    parsedArgs = parseNodeArgs({
      args: argv,
      options: {
        days: { type: "string" },
        dir: { type: "string" },
        "screenshots-dir": { type: "string" },
        "no-screenshots": { type: "boolean", default: false },
        "screenshots-only": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    log.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  const { values } = parsedArgs;
  if (values.help) {
    console.log(
      "Usage: clean-tracker [--days N] [--dir path] [--screenshots-dir path]\n" +
        "                    [--no-screenshots | --screenshots-only]\n" +
        "  --days N               delete entries older than N days (default: 30)\n" +
        "  --dir P                tracker directory to scan (default: .tracker)\n" +
        "  --screenshots-dir P    screenshots directory to scan (default: .screenshots)\n" +
        "  --no-screenshots       skip screenshot prune\n" +
        "  --screenshots-only     only prune screenshots"
    );
    process.exit(0);
  }
  const rawDays = typeof values.days === "string" ? values.days : undefined;
  const days = rawDays === undefined ? 30 : Number.parseInt(rawDays, 10);
  if (!Number.isFinite(days) || days < 0) {
    log.error(`--days requires a non-negative integer, got: ${rawDays}`);
    process.exit(1);
  }
  const screenshotsOnly = values["screenshots-only"] === true;
  return {
    days,
    dir: typeof values.dir === "string" ? values.dir : DEFAULT_DIR,
    screenshotsDir: typeof values["screenshots-dir"] === "string" ? values["screenshots-dir"] : DEFAULT_SCREENSHOTS_DIR,
    cleanTracker: !screenshotsOnly,
    cleanScreenshots: screenshotsOnly || values["no-screenshots"] !== true,
  };
}

export async function cleanTrackerMain(argv: string[] = process.argv.slice(2)): Promise<{
  trackerDeleted: number;
  screenshotsDeleted: number;
  sessionsDeleted: number;
  sqlRowsDeleted: number;
}> {
  const {
    days,
    dir,
    screenshotsDir,
    cleanTracker,
    cleanScreenshots,
  } = parseArgs(argv);
  if (!cleanTracker && !cleanScreenshots) {
    log.error("No prune targets selected — --no-screenshots with a tracker-skipping combo disabled every target. Nothing to do.");
    process.exit(1);
  }
  let trackerDeleted = 0;
  let screenshotsDeleted = 0;
  let sessionsDeleted = 0;
  let sqlRowsDeleted = 0;
  if (cleanTracker) {
    trackerDeleted = cleanOldTrackerFiles(days, dir);
    log.success(
      `Deleted ${trackerDeleted} stale tracker file${trackerDeleted === 1 ? "" : "s"} (older than ${days} day${days === 1 ? "" : "s"}) from ${dir}`
    );
    sessionsDeleted = cleanOldSessionFiles(days, dir);
    if (sessionsDeleted > 0) {
      log.success(
        `Deleted ${sessionsDeleted} stale sessions file${sessionsDeleted === 1 ? "" : "s"} (older than ${days} day${days === 1 ? "" : "s"}) from ${dir}`,
      );
    }
    const daemonLogsDeleted = cleanOldDaemonLogs(days, dir);
    if (daemonLogsDeleted > 0) {
      log.success(
        `Deleted ${daemonLogsDeleted} stale daemon log${daemonLogsDeleted === 1 ? "" : "s"} (older than ${days} day${days === 1 ? "" : "s"}) from ${dir}/daemons`,
      );
    }
    const cutoffDate = dateLocal(new Date(Date.now() - days * 24 * 3600 * 1000));
    const sqlPrune = pruneStateDb(dir, cutoffDate);
    sqlRowsDeleted =
      sqlPrune.runEventsDeleted +
      sqlPrune.runsDeleted +
      sqlPrune.itemsDeleted +
      sqlPrune.logsDeleted +
      sqlPrune.sessionEventsDeleted +
      sqlPrune.filesDeleted +
      sqlPrune.taskAttemptsDeleted +
      sqlPrune.workerCommandsDeleted;
    if (sqlRowsDeleted > 0) {
      log.success(
        `Deleted ${sqlRowsDeleted} SQLite row${sqlRowsDeleted === 1 ? "" : "s"} ` +
          `(run_events=${sqlPrune.runEventsDeleted} runs=${sqlPrune.runsDeleted} ` +
          `items=${sqlPrune.itemsDeleted} logs=${sqlPrune.logsDeleted} ` +
          `session_events=${sqlPrune.sessionEventsDeleted} files=${sqlPrune.filesDeleted} ` +
          `task_attempts=${sqlPrune.taskAttemptsDeleted} worker_commands=${sqlPrune.workerCommandsDeleted}) ` +
          `older than ${days} day${days === 1 ? "" : "s"}`,
      );
    }
    const uploadsRemoved = await sweepOrphanUploadDirs(dir);
    if (uploadsRemoved > 0) {
      log.success(
        `Removed ${uploadsRemoved} orphan upload dir${uploadsRemoved === 1 ? "" : "s"} from ${dir}/uploads`
      );
    }
  }
  if (cleanScreenshots) {
    screenshotsDeleted = cleanOldScreenshots(days, screenshotsDir);
    log.success(
      `Deleted ${screenshotsDeleted} stale screenshot${screenshotsDeleted === 1 ? "" : "s"} (older than ${days} day${days === 1 ? "" : "s"}) from ${screenshotsDir}`
    );
  }
  return { trackerDeleted, screenshotsDeleted, sessionsDeleted, sqlRowsDeleted };
}

if (isMainModule(import.meta.url)) {
  cleanTrackerMain()
    .then(() => process.exit(0))
    .catch((err) => {
      log.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}

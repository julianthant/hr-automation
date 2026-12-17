import { triageFailure } from "@hr-automation/services/llm/triage";
import { sanityCheckRecord, inferRuleSpec, type CheckableRecord } from "@hr-automation/services/llm/sanity-check";
import { suggestSelectors } from "@hr-automation/services/llm/selector-suggest";
import { summarizeRun } from "@hr-automation/services/llm/summarize-run";
import { buildTextPool, summarizeTextPool } from "@hr-automation/services/llm/text-pool";
import { errorMessage } from "@hr-automation/domain/errors";
import {
  buildSharePointRosterDownloadHandler,
  buildSharePointListHandler,
  getSharePointDownloadStatus,
} from "@hr-automation/workflows/sharepoint-download";
import { log } from "@hr-automation/tracker/log";
import { type AccountVault, accountInput, accountStatus, readAccount, saveAccount, windowsVault } from "@hr-automation/platform/account";
import { dashboardControl } from "@hr-automation/operations/control/dashboard";
import { inputRuns } from "@hr-automation/operations/control/enqueue";
import { setupProblem } from "@hr-automation/workflows/setup";
import { DEFAULT_DIR } from "@hr-automation/tracker/jsonl";
import { buildTaskDependenciesHandler } from "@hr-automation/operations/dependencies";
import type { DashboardScope } from "@hr-automation/tracker/dashboard/scope";
import { resumeRecoverableOcrApprovals, sweepStuckOcrRows } from "@hr-automation/operations/ocr";
import { sweepStuckOathUploadRows } from "@hr-automation/operations/oath-upload";
import { startDependencyScheduler } from "@hr-automation/workflows/tasks/scheduler";
import { captureStore } from "@hr-automation/operations/capture/state";
import {
  scanFailurePatterns,
  scanOrphanedQueueItems,
} from "@hr-automation/operations/sweeps";
import { prepareTracker as prepareStorage } from "@hr-automation/tracker/dashboard/maintenance";
import { captureService } from "@hr-automation/operations/capture/service";
import { documents } from "@hr-automation/tracker/dashboard/documents";
import { workflowEditor } from "./tracker/dashboard/editor.js";
import { historyQueries } from "@hr-automation/tracker/dashboard/history";
import { inbox, mutation } from "@hr-automation/tracker/dashboard/inbox";
import { liveQueries, projectionQueries } from "@hr-automation/tracker/dashboard/live-queries";
import { preferences } from "@hr-automation/tracker/dashboard/preferences";
import { createRunLauncher } from "@hr-automation/operations/run-launch";
import { readRunSource } from "@hr-automation/operations/run-source";
import { uploadServices } from "@hr-automation/operations/uploads";

import { listRosters, resolveRosterDirs } from "@hr-automation/services/matching/roster-loader";
import { buildWorkflowsHandler } from "@hr-automation/workflows/metadata";
import { effectiveMetadata } from "./tracker/workflow-presentation/effective.js";

function rosters(deps: DashboardScope) {
  const merged = resolveRosterDirs(deps.dir).flatMap((dir) => listRosters(dir));
  merged.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return merged.map((roster) => ({
    filename: roster.filename,
    path: roster.path,
    bytes: roster.sizeBytes,
    modifiedAt: new Date(roster.mtimeMs).toISOString(),
  }));
}

const assist = {
  triageFailure,
  suggestSelectors,
  summarizeRun,
  sanity: (record: CheckableRecord, workflow?: string) =>
    sanityCheckRecord(record, { rules: inferRuleSpec(record), workflow }),
  status() {
    const pool = buildTextPool();
    return { configured: pool.length > 0, pool: summarizeTextPool(pool) };
  },
};

function services(scope: DashboardScope & { accountVault?: () => AccountVault }) {
  const { dir, repoRoot, screenshotsDir, accountVault } = scope;
  const control = dashboardControl(dir, screenshotsDir);
  return {
    log, errorMessage, setupProblem, assist,
    account: { accountInput, accountStatus, readAccount, saveAccount, windowsVault, open: accountVault ?? windowsVault },
    capture: captureService(dir),
    control,
    editor: workflowEditor(repoRoot),
    files: documents(scope),
    history: {
      ...historyQueries(scope),
      definitions: () => buildWorkflowsHandler()().map((m) => effectiveMetadata(m, repoRoot ?? process.cwd())),
      rosters: () => rosters(scope),
    },
    launcher: createRunLauncher(dir, control.retry),
    live: liveQueries(scope),
    notifications: { inbox: inbox.bind(null, dir), mutation },
    projection: () => projectionQueries(scope),
    runs: inputRuns(dir),
    settings: preferences(scope, () => getSharePointDownloadStatus().inFlight),
    sharePoint: {
      list: () => buildSharePointListHandler()(),
      status: getSharePointDownloadStatus,
      download: buildSharePointRosterDownloadHandler(),
    },
    source: readRunSource.bind(null, dir),
    taskDependencies: buildTaskDependenciesHandler({ trackerDir: dir }),
    ...uploadServices(dir),
  };
}

function prepareTracker(opts: Parameters<typeof prepareStorage>[0]) {
  return prepareStorage(opts, {
    sweepStuckOcrRows, sweepStuckOathUploadRows, resumeRecoverableOcrApprovals,
    scanFailurePatterns, scanOrphanedQueueItems, startDependencyScheduler,
    sweepExpired: () => captureStore.sweepExpired(), errorMessage,
  });
}

export const dashboardRuntime = { defaultDir: DEFAULT_DIR, services, prepareTracker, log };

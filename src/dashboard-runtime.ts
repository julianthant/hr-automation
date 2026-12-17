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
} from "./workflows/sharepoint-download/index.js";
import { log } from "@hr-automation/tracker/log";
import { type AccountVault, accountInput, accountStatus, readAccount, saveAccount, windowsVault } from "@hr-automation/platform/account";
import { dashboardControl } from "./control/dashboard.js";
import { inputRuns } from "./control/enqueue.js";
import { setupProblem } from "./desktop/setup.js";
import { DEFAULT_DIR } from "@hr-automation/tracker/jsonl";
import { buildTaskDependenciesHandler } from "./tracker/tasks/http.js";
import type { DashboardScope } from "@hr-automation/tracker/dashboard/scope";
import { resumeRecoverableOcrApprovals, sweepStuckOcrRows } from "./tracker/dashboard/ocr/index.js";
import { sweepStuckOathUploadRows } from "./tracker/dashboard/oath-upload/http.js";
import { startDependencyScheduler } from "./tracker/tasks/scheduler.js";
import { captureStore } from "./tracker/dashboard/capture-state.js";
import {
  scanFailurePatterns,
  scanOrphanedQueueItems,
} from "./tracker/dashboard/sweeps.js";
import { prepareTracker as prepareStorage } from "@hr-automation/tracker/dashboard/maintenance";
import { captureService } from "./tracker/dashboard/capture-service.js";
import { documents } from "@hr-automation/tracker/dashboard/documents";
import { workflowEditor } from "./tracker/dashboard/editor.js";
import { historyQueries } from "@hr-automation/tracker/dashboard/history";
import { inbox, mutation } from "@hr-automation/tracker/dashboard/inbox";
import { liveQueries, projectionQueries } from "@hr-automation/tracker/dashboard/live-queries";
import { preferences } from "@hr-automation/tracker/dashboard/preferences";
import { createRunLauncher } from "./tracker/dashboard/run-launch.js";
import { readRunSource } from "./tracker/dashboard/run-source.js";
import { uploadServices } from "./tracker/dashboard/uploads.js";

import { listRosters, resolveRosterDirs } from "@hr-automation/services/matching/roster-loader";
import { buildWorkflowsHandler } from "./tracker/dashboard/workflows.js";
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

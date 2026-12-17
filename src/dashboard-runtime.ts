import { triageFailure } from "./services/llm/triage.js";
import { sanityCheckRecord, inferRuleSpec, type CheckableRecord } from "./services/llm/sanity-check.js";
import { suggestSelectors } from "./services/llm/selector-suggest.js";
import { summarizeRun } from "./services/llm/summarize-run.js";
import { buildTextPool, summarizeTextPool } from "./services/llm/text-pool.js";
import { errorMessage } from "./utils/errors.js";
import {
  buildSharePointRosterDownloadHandler,
  buildSharePointListHandler,
  getSharePointDownloadStatus,
} from "./workflows/sharepoint-download/index.js";
import { log } from "./utils/log.js";
import { accountInput, accountStatus, readAccount, saveAccount, windowsVault } from "./utils/account.js";
import { dashboardControl } from "./control/dashboard.js";
import { inputRuns } from "./control/enqueue.js";
import { setupProblem } from "./desktop/setup.js";
import { DEFAULT_DIR } from "./tracker/jsonl.js";
import { buildTaskDependenciesHandler } from "./tracker/tasks/http.js";
import type { DashboardScope } from "./tracker/dashboard/scope.js";
import { prepareTracker } from "./tracker/dashboard/maintenance.js";
import { captureService } from "./tracker/dashboard/capture-service.js";
import { documents } from "./tracker/dashboard/documents.js";
import { workflowEditor } from "./tracker/dashboard/editor.js";
import { historyQueries } from "./tracker/dashboard/history.js";
import { inbox, mutation } from "./tracker/dashboard/inbox.js";
import { liveQueries, projectionQueries } from "./tracker/dashboard/live-queries.js";
import { preferences } from "./tracker/dashboard/preferences.js";
import { createRunLauncher } from "./tracker/dashboard/run-launch.js";
import { readRunSource } from "./tracker/dashboard/run-source.js";
import { uploadServices } from "./tracker/dashboard/uploads.js";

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

function services(scope: DashboardScope) {
  const { dir, repoRoot, screenshotsDir, accountVault } = scope;
  const control = dashboardControl(dir, screenshotsDir);
  return {
    log, errorMessage, setupProblem, assist,
    account: { accountInput, accountStatus, readAccount, saveAccount, windowsVault, open: accountVault ?? windowsVault },
    capture: captureService(dir),
    control,
    editor: workflowEditor(repoRoot),
    files: documents(scope),
    history: historyQueries(scope),
    launcher: createRunLauncher(dir, control.retry),
    live: liveQueries(scope),
    notifications: { inbox: inbox.bind(null, dir), mutation },
    projection: () => projectionQueries(scope),
    runs: inputRuns(dir),
    settings: preferences(scope),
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

export const dashboardRuntime = { defaultDir: DEFAULT_DIR, services, prepareTracker, log };

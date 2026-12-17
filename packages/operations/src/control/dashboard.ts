import { listWorkflows } from "@hr-automation/tracker/jsonl";
import { buildCancelRunningHandler, buildKillBrowserHandler } from "@hr-automation/runtime/control/cancel";
import {
  buildDaemonsListHandler,
  buildDaemonsSpawnHandler,
  buildDaemonsStopHandler,
  buildDrainWorkerHandler,
  buildFocusBrowserHandler,
  buildHealthCheckBrowserHandler,
  buildRefreshBrowserHandler,
  buildReopenBrowserHandler,
  buildSetAutoRecoveryHandler,
  buildStopWorkerHandler,
  buildStopDaemonInstanceHandler,
  resolveBrowserDaemonPort,
} from "@hr-automation/runtime/control/worker-control";
import { buildDeleteEntryHandler } from "@hr-automation/runtime/control/delete";
import { buildApproveEidHandler, buildDismissEidHandler, buildNotThisPersonHandler, buildEntryReEnqueueHandler } from "./ops/index.js";
import { buildFindPriorByKeyHandler, buildQueueBumpHandler, buildSaveDataHandler, readQueueDepth } from "@hr-automation/runtime/control/queue";
import { performWorkflowAction } from "./actions/perform-workflow-action.js";
import { buildOcrDiscardHandler } from "./ocr/discard.js";
import { stopWorkflow } from "@hr-automation/runtime/control/stop-workflow";

export function dashboardControl(dir: string, screenshotsDir?: string) {
  return {
    retry: async (workflow: string, target: { id: string; runId: string }) => {
      const result = await performWorkflowAction({
        action: "retry", scope: "row", source: "queue-panel", workflowId: workflow,
        targets: [{ workflowId: workflow, id: target.id, runId: target.runId }],
      }, { dir });
      if (!result.results[0]?.ok) throw new Error(result.results[0]?.error ?? result.error ?? "Could not rerun this item.");
    },
    discard: buildOcrDiscardHandler({ trackerDir: dir }),
    stopDaemonInstance: buildStopDaemonInstanceHandler(dir),
    stopWorkflow: stopWorkflow.bind(null, dir),
    action: (input: Parameters<typeof performWorkflowAction>[0]) =>
      performWorkflowAction(input, input.action === "delete" ? { dir, screenshotsDir } : { dir }),
    browserPort: (workflow: string, instance: string) => resolveBrowserDaemonPort(dir, workflow, instance),
    queueDepth() {
      const result: Record<string, number> = {};
      for (const workflow of listWorkflows(dir)) result[workflow] = readQueueDepth(workflow, dir);
      return result;
    },
    entryReEnqueue: buildEntryReEnqueueHandler(dir, { withData: true }),
    approveEid: buildApproveEidHandler(dir),
    dismissEid: buildDismissEidHandler(dir),
    notThisPerson: buildNotThisPersonHandler(dir),
    saveData: buildSaveDataHandler(dir),
    findPriorByKey: buildFindPriorByKeyHandler(dir),
    cancelRunning: buildCancelRunningHandler(dir),
    killBrowser: buildKillBrowserHandler(dir),
    refreshBrowser: buildRefreshBrowserHandler(dir),
    focusBrowser: buildFocusBrowserHandler(dir),
    reopenBrowser: buildReopenBrowserHandler(dir),
    healthCheckBrowser: buildHealthCheckBrowserHandler(dir),
    setAutoRecovery: buildSetAutoRecoveryHandler(dir),
    drainWorker: buildDrainWorkerHandler(dir),
    stopWorker: buildStopWorkerHandler(dir),
    queueBump: buildQueueBumpHandler(dir),
    daemonsList: buildDaemonsListHandler(dir),
    daemonsSpawn: buildDaemonsSpawnHandler(dir),
    daemonsStop: buildDaemonsStopHandler(dir),
    deleteEntry: buildDeleteEntryHandler(dir, { screenshotsDir }),
  };
}

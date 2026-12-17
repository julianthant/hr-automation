import type { RunOptions } from "@hr-automation/contracts/run-options";
import { enqueueFromHttp, validateEnqueueRequest } from "../core/dispatch.js";
import { loadWorkflow } from "../core/workflow-loaders.js";
import { isDashboardInputRunWorkflow } from "@hr-automation/domain/dashboard-run-surfaces";
import { buildSupersedePriorRunsHandler } from "@hr-automation/runtime/control/supersede";

interface RequestOptions {
  inputs: unknown[];
  parentRunId?: string;
  skipSteps?: string[];
  preset?: string;
  runOptions: RunOptions;
}

export function inputRuns(dir: string) {
  return {
    enabled: isDashboardInputRunWorkflow,
    validate: (workflow: string, inputs: unknown[]) => validateEnqueueRequest(workflow, inputs),
    steps: async (workflow: string) => (await loadWorkflow(workflow))?.config.steps,
    enqueue(workflow: string, input: RequestOptions) {
      const { skipSteps, preset, runOptions, parentRunId } = input;
      const enqueueInputs =
        skipSteps || preset
          ? input.inputs.map((item) => {
              const base =
                item && typeof item === "object" && !Array.isArray(item)
                  ? (item as Record<string, unknown>)
                  : { value: item };
              return {
                ...base,
                __runtimeOptions: {
                  ...(skipSteps ? { skipSteps } : {}),
                  ...(preset ? { preset } : {}),
                },
              };
            })
          : input.inputs;

      const supersede = buildSupersedePriorRunsHandler(dir);
      return enqueueFromHttp(workflow, enqueueInputs, {
        trackerDir: dir,
        ...(parentRunId ? { parentRunId } : {}),
        ...(runOptions.parallelWorkers !== undefined ? { runOptions } : {}),
        supersedePriorRuns: async (items) => {
          await supersede({
            workflow,
            itemIds: items.map((i) => i.itemId),
            exceptRunIds: items.map((i) => i.runId),
          });
        },
      });
    },
  };
}

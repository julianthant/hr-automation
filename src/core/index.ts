import { defineWorkflow as registerWorkflow, runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import type { WorkflowConfig, WorkflowRuntime } from "@hr-automation/runtime/kernel/types";
import { requireSetup } from "../desktop/setup.js";
import { Session } from "@hr-automation/browser/session";
import { listWorkflowNames } from "./workflow-loaders.js";

const runtime: WorkflowRuntime = {
  launch: (systems, options) => Session.launch(systems, options),
  isDaemonCapable: name => listWorkflowNames().includes(name),
  requireSetup,
  runWorkflow,
};

export function defineWorkflow<TData, TSteps extends readonly string[]>(config: WorkflowConfig<TData, TSteps>) {
  return registerWorkflow(config, runtime);
}

import { runWorkflowDaemon } from "@hr-automation/runtime/daemon/daemon";
import { log } from "@hr-automation/tracker/log";
import { loadWorkflow, listWorkflowNames } from "../../../src/core/workflow-loaders.js";

async function main(): Promise<void> {
  if (process.env.HR_AUTOMATION_DUO_WEBAUTHN === undefined) {
    process.env.HR_AUTOMATION_DUO_WEBAUTHN = "1";
  }

  const workflowName = process.argv[2];
  if (workflowName === "--validate") {
    for (const name of listWorkflowNames()) {
      const workflow = await loadWorkflow(name);
      if (workflow?.config.name !== name) throw new Error(`Invalid workflow registration for ${name}`);
    }
    log.success(`Validated workflow imports: ${listWorkflowNames().join(", ")}`);
    return;
  }
  if (!workflowName) {
    log.error("cli-daemon: missing workflow name argument");
    process.exit(1);
  }
  const workflow = await loadWorkflow(workflowName);
  if (!workflow) {
    log.error(
      `cli-daemon: unknown workflow '${workflowName}' (registered: ${listWorkflowNames().join(", ")})`,
    );
    process.exit(1);
  }
  await runWorkflowDaemon(workflow);
  process.exit(0);
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  log.error(`cli-daemon: fatal ${msg}`);
  if (err instanceof Error && err.stack) log.error(err.stack);
  process.exit(1);
});

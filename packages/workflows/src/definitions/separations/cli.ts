import { runWorkflow, runWorkflowBatch } from "@hr-automation/runtime/kernel/workflow";
import { buildCliAdapter } from "@hr-automation/runtime/cli-adapter";
import { buildBatchPreEmitPending } from "@hr-automation/runtime/pre-emit-helpers";
import { PATHS } from "@hr-automation/services/config";
import { getProcessIsolatedSessionDir } from "@hr-automation/browser/session";
import { rmSync } from "node:fs";
import { separationsWorkflow } from "./workflow.js";
import type { SeparationInput } from "@hr-automation/contracts/inputs/separations";

const runSeparationDaemonCli = buildCliAdapter<[string[]], SeparationInput>({
  workflow: separationsWorkflow,
  emptyMessage: "runSeparationCli: no doc IDs provided",
  buildInputs: (ids) => ids.map((docId) => ({ docId })),
  deriveItemId: (item) => item.docId,
  buildPendingData: (item) => ({ docId: item.docId }),
});

export async function runSeparation(docId: string): Promise<void> {
  const sessionDir = getProcessIsolatedSessionDir(PATHS.ukgSessionSep);
  try {
    await runWorkflow(separationsWorkflow, { docId });
  } finally {
    try { rmSync(sessionDir, { recursive: true, force: true }); } catch (ignored) { void ignored; }
  }
}

export async function runSeparationBatch(
  docIds: string[],
): Promise<{ total: number; succeeded: number; failed: number }> {
  const sessionDir = getProcessIsolatedSessionDir(PATHS.ukgSessionSep);
  const items = docIds.map((id) => ({ docId: id }));
  try {
    const result = await runWorkflowBatch(separationsWorkflow, items, {
      deriveItemId: (item) => (item as SeparationInput).docId,
      onPreEmitPending: buildBatchPreEmitPending({
        workflow: separationsWorkflow,
        buildPendingData: (item) => ({ docId: item.docId }),
        deriveId: (item) => item.docId,
      }),
    });
    return { total: result.total, succeeded: result.succeeded, failed: result.failed };
  } finally {
    try { rmSync(sessionDir, { recursive: true, force: true }); } catch (ignored) { void ignored; }
  }
}

export async function runSeparationCli(
  docIds: string[],
  options: { new?: boolean; parallel?: number } = {},
): Promise<void> {
  await runSeparationDaemonCli(docIds, options);
}

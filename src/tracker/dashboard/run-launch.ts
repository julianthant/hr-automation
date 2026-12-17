import { requireSetup } from "../../desktop/setup.js";
import { randomUUID } from "node:crypto";
import { performWorkflowAction } from "../../control/actions/perform-workflow-action.js";
import { enqueueFromHttp } from "../../core/daemon/enqueue-dispatch.js";
import { deriveItemId, splitPrefilled } from "../../core/kernel/workflow.js";
import { loadWorkflow } from "../../core/workflow-loaders.js";
import { applyInputRunOptions, getInputRunConfig, parseRunEntries } from "../../dashboard/lib/input-run-registry.js";
import { isDashboardInputRunWorkflow } from "../../domain/dashboard-run-surfaces.js";
import type { RunDraft, RunPlan } from "@hr-automation/contracts/run-launch";
import { checkAvailable, fingerprint, readRunSource } from "./run-source.js";

function typedInputs(draft: Extract<RunDraft, { kind: "new" }>) {
  const { workflow, text, mode, dryRun, crmCheck } = draft;
  if (!isDashboardInputRunWorkflow(workflow)) throw new Error("This workflow does not accept typed runs.");
  const config = getInputRunConfig(workflow);
  if (!config || (dryRun && !config.supportsDryRun) ||
      Boolean(config.supportsCrmCheck) !== (crmCheck !== undefined)) {
    throw new Error("These options are unavailable for this workflow.");
  }
  const { inputs } = parseRunEntries(workflow, text, mode);
  return applyInputRunOptions(inputs, { mode, crmCheck, dryRun });
}

async function prepare(dir: string, draft: RunDraft) {
  const target = draft.kind === "rerun" ? draft.source : undefined;
  const workflow = draft.kind === "new" ? draft.workflow : draft.source.workflow;
  const prior = target && readRunSource(dir, target);
  if (draft.kind === "rerun" && prior?.source.version !== draft.version) {
    throw new Error("The earlier run changed. Reopen Rerun to review it again.");
  }
  const browserMode = draft.browserMode ?? prior?.source.browserMode ?? "headed";
  const confirmRepeat = Boolean(prior && !prior.source.dryRun);
  if (prior && target && !prior.source.configurable) {
    if (draft.priority || draft.preset !== prior.source.preset || browserMode !== prior.source.browserMode) throw new Error("This run requires its original options.");
    requireSetup(workflow, splitPrefilled(prior.input).runtimeOptions?.skipSteps);
    return {
      count: 1, omitted: splitPrefilled(prior.input).runtimeOptions?.skipSteps ?? [],
      confirmRepeat, digest: fingerprint(draft),
      dispatch: async () => {
        const result = await performWorkflowAction({
          action: "retry", scope: "row", source: "queue-panel", workflowId: workflow,
          targets: [{ workflowId: workflow, id: target.id, runId: target.runId }],
        }, { dir });
        if (!result.results[0]?.ok) throw new Error(result.results[0]?.error ?? result.error ?? "Could not rerun this item.");
      },
    };
  }
  const wf = await loadWorkflow(workflow);
  if (!wf) throw new Error("Workflow is unavailable.");
  const preset = wf.config.presets?.find((item) => item.id === draft.preset);
  if (!preset && draft.preset !== "full") throw new Error("The selected step preset is unavailable.");
  const omitted = [...(preset?.skipSteps ?? [])];
  requireSetup(workflow, omitted);
  let inputs: unknown[];
  if (prior) {
    const { runtimeOptions } = splitPrefilled(prior.input);
    const original = wf.config.presets?.find((item) => item.id === prior.source.preset);
    if (fingerprint(original?.skipSteps ?? []) !== fingerprint(runtimeOptions?.skipSteps ?? [])) {
      throw new Error("The original step selection is no longer available.");
    }
    inputs = [prior.input];
  } else if (draft.kind === "new") {
    inputs = typedInputs(draft);
    if (wf.config.expandHttpInputs) {
      inputs = [...await wf.config.expandHttpInputs(inputs.map(item => wf.config.schema.parse(item)), { trackerDir: dir })];
    }
  } else {
    throw new Error("Missing rerun source.");
  }
  if (!inputs.length) throw new Error("Enter at least one item.");
  const ids = new Set<string>();
  const prepared = inputs.map((input, index) => {
    const { cleaned, prefilled, runtimeOptions } = splitPrefilled(input);
    const parsed = wf.config.schema.safeParse(cleaned);
    if (!parsed.success) throw new Error(`Entry ${index + 1}: ${parsed.error.issues[0].message}`);
    const id = wf.config.deriveItemId ? wf.config.deriveItemId(cleaned) : deriveItemId(cleaned, "");
    if (!id || (target && target.id !== id)) throw new Error("The input no longer identifies the same item.");
    if (ids.has(id)) throw new Error(`Entry ${index + 1} conflicts with another entry for the same item.`);
    ids.add(id);
    const runtime = { ...runtimeOptions, ...(browserMode === "headless" ? { browserMode } : {}) };
    delete runtime.preset;
    delete runtime.skipSteps;
    if (preset) Object.assign(runtime, { preset: preset.id, skipSteps: omitted });
    return {
      ...cleaned as Record<string, unknown>,
      ...(prefilled ? { prefilledData: prefilled } : {}),
      ...(Object.keys(runtime).length ? { __runtimeOptions: runtime } : {}),
    };
  });
  checkAvailable(dir, workflow, [...ids]);
  return {
    count: prepared.length, omitted, confirmRepeat,
    digest: fingerprint([draft, prepared, wf.config.steps, [...ids]]),
    dispatch: async () => {
      const result = await enqueueFromHttp(workflow, prepared, {
        trackerDir: dir, parentRunId: prior?.parentRunId, rerunOf: target?.runId,
        priority: draft.priority ? 1 : 0,
        // Shares the enqueue mutex with /api/enqueue. Never cancel another
        // operator's active item to make room for a reviewed plan.
        supersedePriorRuns(items) {
          if (items.length !== ids.size || items.some(item => !ids.has(item.itemId))) {
            throw new Error("The planned population changed. Check again.");
          }
          checkAvailable(dir, workflow, [...ids]);
        },
      });
      if (!result.ok) throw new Error(result.error ?? "The queue did not accept this run.");
    },
  };
}

interface Ticket {
  request: string;
  confirmRepeat: boolean;
  digest: string;
  expires: number;
  receipt?: Promise<void>;
}

// Keep only a keyed digest, never a draft containing protected fields.
// An exact retry after a dropped response observes the same dispatch.
export function createRunLauncher(dir: string) {
  const tickets = new Map<string, Ticket>();
  return {
    async plan(draft: RunDraft): Promise<RunPlan> {
      const { count, omitted, digest, confirmRepeat } = await prepare(dir, draft);
      const now = Date.now();
      for (const [id, ticket] of tickets) if (ticket.expires <= now) tickets.delete(id);
      const token = randomUUID();
      tickets.set(token, { digest, request: fingerprint(draft), confirmRepeat, expires: now + 300_000 });
      return { token, count, omitted, confirmRepeat };
    },
    async start(draft: RunDraft, token: string, acknowledged: boolean) {
      const ticket = tickets.get(token);
      if (!ticket || ticket.expires <= Date.now()) throw new Error("Checks expired. Check again.");
      if (ticket.request !== fingerprint(draft)) throw new Error("Run settings changed. Check again.");
      if (ticket.confirmRepeat && !acknowledged) throw new Error("Confirm the risk of repeating an earlier transaction.");
      ticket.receipt ??= (async () => {
        const plan = await prepare(dir, draft);
        if (ticket.digest !== plan.digest) throw new Error("Run settings changed. Check again.");
        await plan.dispatch();
      })();
      await ticket.receipt;
    },
  };
}

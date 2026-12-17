import { normalizeRunOptions, type RunOptions } from "@hr-automation/contracts/run-options";
import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { PARENT_RUN_ID_VALIDATION_HINT, parseOptionalParentRunId } from "../parent-run-id.js";
import { jsonResponse, readJsonRequest } from "../responses.js";

interface EnqueueBody {
  workflow?: string;
  inputs?: unknown[];
  parentRunId?: unknown;
  skipSteps?: unknown;
  preset?: unknown;
  parallelWorkers?: unknown;
}

export function registerEnqueueRoute(app: Hono, deps: DashboardHonoDeps): void {
  const { runs, errorMessage, setupProblem, log } = deps.services;
  app.post("/api/enqueue", async (c) => {
    try {
      const parsed = await readJsonRequest(c.req.raw, 65_536);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, error: parsed.error }, 400);
      }

      const input = parsed.body as EnqueueBody;
      const workflow = input.workflow?.trim();
      if (!workflow) return jsonResponse({ ok: false, error: "workflow is required" }, 400);
      if (!runs.enabled(workflow)) {
        return jsonResponse({
          ok: false,
          workflow,
          enqueued: 0,
          error: `workflow is not enabled for dashboard input runs: ${workflow}`,
        }, 400);
      }
      if (!Array.isArray(input.inputs) || input.inputs.length === 0) {
        return jsonResponse({ ok: false, error: "inputs must be a non-empty array" }, 400);
      }

      const parentRunId = parseOptionalParentRunId(input.parentRunId);
      if (input.parentRunId !== undefined && input.parentRunId !== null && parentRunId === undefined) {
        return jsonResponse({ ok: false, error: PARENT_RUN_ID_VALIDATION_HINT }, 400);
      }

      const options = await parsePreset(workflow, input, runs);
      if (options instanceof Response) return options;
      const { skipSteps, preset } = options;

      let runOptions: RunOptions;
      try {
        runOptions = normalizeRunOptions({ parallelWorkers: input.parallelWorkers });
      } catch (err) {
        return jsonResponse({ ok: false, workflow, enqueued: 0, error: errorMessage(err) }, 400);
      }

      const problem = setupProblem(workflow, skipSteps);
      if (problem) return jsonResponse({ ok: false, error: problem }, 400);
      const validation = await runs.validate(workflow, input.inputs);
      if (!validation.ok) return jsonResponse({ ok: false, workflow, enqueued: 0, error: validation.error }, 400);

      void runs.enqueue(workflow, {
        inputs: input.inputs, skipSteps, preset, parentRunId, runOptions,
      }).catch((err) => {
        log.error(`[POST /api/enqueue] background task failed: ${errorMessage(err)}`);
      });
      return jsonResponse({ ok: true, workflow, enqueued: input.inputs.length }, 202);
    } catch (err) {
      return jsonResponse({ ok: false, error: errorMessage(err) }, 500);
    }
  });
}

async function parsePreset(
  workflow: string, input: { skipSteps?: unknown; preset?: unknown }, runs: DashboardHonoDeps["services"]["runs"],
) {
  let skipSteps: string[] | undefined;
  let preset: string | undefined;
  if (input.skipSteps !== undefined && input.skipSteps !== null) {
    if (!Array.isArray(input.skipSteps) || !input.skipSteps.every((s) => typeof s === "string")) {
      return jsonResponse({ ok: false, error: "skipSteps must be a string[]" }, 400);
    }
    if (input.skipSteps.length > 0) {
      const steps = await runs.steps(workflow);
      if (!steps) {
        return jsonResponse({ ok: false, error: `unknown workflow: ${workflow}` }, 400);
      }
      const declared = new Set<string>(steps);
      const unknown = input.skipSteps.filter((s: string) => !declared.has(s));
      if (unknown.length > 0) {
        return jsonResponse({
          ok: false,
          error: `skipSteps contains unknown step name(s) for '${workflow}': ${unknown.join(", ")}`,
        }, 400);
      }
      skipSteps = [...input.skipSteps] as string[];
    }
  }
  if (input.preset !== undefined && input.preset !== null) {
    if (typeof input.preset !== "string" || input.preset.trim().length === 0) {
      return jsonResponse({ ok: false, error: "preset must be a non-empty string" }, 400);
    }
    preset = input.preset.trim();
  }

  return { skipSteps, preset };
}

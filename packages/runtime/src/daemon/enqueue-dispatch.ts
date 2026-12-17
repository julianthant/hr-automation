import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { runOptionsToDaemonFlags, type RunOptions } from "@hr-automation/contracts/run-options";
import type { RegisteredWorkflow } from "../kernel/types.js";
import { splitPrefilled } from "../kernel/workflow-tracker-data.js";
import { buildPendingTrackerData } from "../pending-data.js";
import { deriveRowArchetype, resolveArchetype } from "@hr-automation/domain/row-archetype";
import { resolveQueueRowKindFromValue } from "@hr-automation/domain/queue-row-kind";
import { buildTraceId } from "@hr-automation/domain/queue-trace-id";
import { allocateLowestBatchDisplayOrdinal } from "@hr-automation/tracker/batch-display-ordinal";
import { DEFAULT_DIR, emitTrackerRow, type StampedData } from "@hr-automation/tracker/jsonl";
import { KeyedMutex } from "@hr-automation/platform/keyed-mutex";
import { log } from "@hr-automation/tracker/log";

export type WorkflowLoader = (name: string) => Promise<RegisteredWorkflow<unknown, readonly string[]> | null>;

const enqueueSupersedeMutex = new KeyedMutex();

export interface EnqueueHttpResult {
  ok: boolean;
  workflow: string;
  enqueued: number;
  error?: string;
}

export interface EnqueueFromHttpOptions {
  priority?: number;
  rerunOf?: string;
  trackerDir?: string;
  parentRunId?: string;
  runOptions?: RunOptions;
  supersedePriorRuns?: (
    items: Array<{ itemId: string; runId: string }>,
  ) => Promise<void> | void;
}

export interface EnqueueValidateResult {
  ok: boolean;
  error?: string;
}

export async function validateEnqueueRequest(
  loadWorkflow: WorkflowLoader,
  workflowName: string,
  inputs: unknown[],
): Promise<EnqueueValidateResult> {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    return { ok: false, error: "inputs must be a non-empty array" };
  }
  const wf = await loadWorkflow(workflowName);
  if (!wf) {
    return { ok: false, error: `unknown workflow: ${workflowName}` };
  }
  for (const input of inputs) {
    const result = wf.config.schema.safeParse(input);
    if (!result.success) {
      return { ok: false, error: `validation failed: ${result.error.message}` };
    }
  }
  return { ok: true };
}

function serializeInputForTracker(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
      out[key] = String(value);
    } else {
      try {
        out[key] = JSON.stringify(value) ?? "[unserializable value]";
      } catch {
        out[key] = "[unserializable value]";
      }
    }
  }
  return out;
}

export function buildTrackerDataForInput(input: unknown): Record<string, string> {
  const baseData = serializeInputForTracker(input);
  const prefilled =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as { prefilledData?: unknown }).prefilledData
      : undefined;
  const data: Record<string, string> =
    prefilled && typeof prefilled === "object" && !Array.isArray(prefilled)
      ? { ...serializeInputForTracker(prefilled), ...baseData }
      : baseData;
  delete data.prefilledData;
  delete data.__runtimeOptions;
  return data;
}

function mergeRuntimeOptions(input: unknown, runtimeOptions: Record<string, unknown>): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const current = (input as { __runtimeOptions?: unknown }).__runtimeOptions;
  const currentRuntimeOptions =
    current && typeof current === "object" && !Array.isArray(current)
      ? current as Record<string, unknown>
      : {};
  return {
    ...(input as Record<string, unknown>),
    __runtimeOptions: {
      ...currentRuntimeOptions,
      ...runtimeOptions,
    },
  };
}

function readHttpRuntimeOptions(
  input: unknown,
  index: number,
): Record<string, unknown> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const value = (input as { __runtimeOptions?: unknown }).__runtimeOptions;
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(
      `input ${index + 1} has invalid __runtimeOptions; expected an object`,
    );
  }
  return value as Record<string, unknown>;
}

export function buildHttpPendingData<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  input: unknown,
  parentRunId?: string,
  runId?: string,
): StampedData {
  const baseData = buildTrackerDataForInput(input);
  const { cleaned, runtimeOptions } = splitPrefilled(input);
  const handlerInput = wf.config.schema.parse(cleaned);
  const rowArchetype = runtimeOptions?.rowShape
    ? deriveRowArchetype(resolveArchetype(wf.config, handlerInput), parentRunId, {
        memberShape: runtimeOptions.rowShape,
      })
    : undefined;
  return buildPendingTrackerData({
    workflow: wf,
    input: handlerInput,
    baseData,
    useInitialTrackerSeed: true,
    nameIdStamp: "if-truthy-on-merged",
    parentRunId,
    ...(runId ? { runId } : {}),
    ...(rowArchetype ? { rowArchetype } : {}),
  });
}

type LoadedWorkflow = NonNullable<Awaited<ReturnType<WorkflowLoader>>>;

export async function enqueueFromHttp(
  loadWorkflow: WorkflowLoader,
  workflowName: string,
  inputs: unknown[],
  trackerDirOrOptions?: string | EnqueueFromHttpOptions,
): Promise<EnqueueHttpResult> {
  const options = typeof trackerDirOrOptions === "string" ? { trackerDir: trackerDirOrOptions } : trackerDirOrOptions ?? {};
  const { trackerDir, parentRunId, supersedePriorRuns } = options;
  if (!Array.isArray(inputs) || inputs.length === 0) {
    return { ok: false, workflow: workflowName, enqueued: 0, error: "inputs must be a non-empty array" };
  }
  const wf = await loadWorkflow(workflowName);
  if (!wf) {
    return { ok: false, workflow: workflowName, enqueued: 0, error: `unknown workflow: ${workflowName}` };
  }
  const resolvedTrackerDir = trackerDir ?? DEFAULT_DIR;
  const effectiveInputs = await expandInputs(wf, inputs, workflowName, resolvedTrackerDir);
  if (!Array.isArray(effectiveInputs)) return effectiveInputs;
  let effectiveParentRunId = parentRunId;
  let operationCoordinatorRunId: string | undefined;
  let batchDisplayOrdinal: number | undefined;
  const forcesInputRunOperation = wf.config.runtimePolicy?.delegation?.alwaysOperationInputRun === true;
  const isDirectInputRunOperation =
    (effectiveInputs.length > 1 || forcesInputRunOperation) && !effectiveParentRunId;
  if (isDirectInputRunOperation) {
    operationCoordinatorRunId = randomUUID();
    effectiveParentRunId = operationCoordinatorRunId;
    batchDisplayOrdinal = allocateLowestBatchDisplayOrdinal(workflowName, resolvedTrackerDir);
  }
  const queuedInputs = isDirectInputRunOperation
    ? effectiveInputs.map((input) => mergeRuntimeOptions(input, { rowShape: "operation-member" }))
    : effectiveInputs;
  for (const input of queuedInputs) {
    const { cleaned } = splitPrefilled(input);
    const result = wf.config.schema.safeParse(cleaned);
    if (!result.success) {
      return {
        ok: false,
        workflow: workflowName,
        enqueued: 0,
        error: `validation failed: ${result.error.message}`,
      };
    }
  }
  const plan = { wf, workflowName, queuedInputs, effectiveInputs, operationCoordinatorRunId, effectiveParentRunId,
    batchDisplayOrdinal, resolvedTrackerDir, options, now: new Date().toISOString() };
  const runEnqueue = () => dispatch(plan);
  try {
    if (supersedePriorRuns) {
      await enqueueSupersedeMutex.runExclusive(workflowName, runEnqueue);
    } else {
      await runEnqueue();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`enqueueFromHttp(${workflowName}): ${message}`);
    return { ok: false, workflow: workflowName, enqueued: 0, error: message };
  }
  return { ok: true, workflow: workflowName, enqueued: queuedInputs.length };
}

async function expandInputs(wf: LoadedWorkflow, inputs: unknown[], workflowName: string, resolvedTrackerDir: string) {
  let effectiveInputs = inputs;
  if (wf.config.expandHttpInputs) {
    try {
      const parsedHttpInputs: unknown[] = [];
      const runtimeOptions = inputs.map(readHttpRuntimeOptions);
      const sharedRuntimeOptions = runtimeOptions[0];
      if (
        runtimeOptions.some(
          (value) => !isDeepStrictEqual(value, sharedRuntimeOptions),
        )
      ) {
        throw new Error(
          "all inputs in one expanded HTTP request must use identical __runtimeOptions",
        );
      }
      for (const input of inputs) {
        const { cleaned } = splitPrefilled(input);
        const result = wf.config.schema.safeParse(cleaned);
        if (!result.success) {
          return {
            ok: false,
            workflow: workflowName,
            enqueued: 0,
            error: `validation failed: ${result.error.message}`,
          };
        }
        parsedHttpInputs.push(result.data);
      }
      const expandedInputs = [
        ...await wf.config.expandHttpInputs(parsedHttpInputs, {
          trackerDir: resolvedTrackerDir,
        }),
      ];
      effectiveInputs = sharedRuntimeOptions
        ? expandedInputs.map((input) =>
            mergeRuntimeOptions(input, sharedRuntimeOptions)
          )
        : expandedInputs;
    } catch (err) {
      return {
        ok: false,
        workflow: workflowName,
        enqueued: 0,
        error: `input expansion failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (effectiveInputs.length === 0) {
      return {
        ok: false,
        workflow: workflowName,
        enqueued: 0,
        error: "input expansion produced no queue items",
      };
    }
  }
  return effectiveInputs;
}

interface DispatchPlan {
  wf: LoadedWorkflow;
  workflowName: string;
  queuedInputs: unknown[];
  effectiveInputs: unknown[];
  operationCoordinatorRunId?: string;
  effectiveParentRunId?: string;
  batchDisplayOrdinal?: number;
  resolvedTrackerDir: string;
  options: EnqueueFromHttpOptions;
  now: string;
}

async function dispatch(plan: DispatchPlan) {
  const { wf, workflowName, queuedInputs, effectiveParentRunId, options } = plan;
  const { supersedePriorRuns, trackerDir } = options;
  const daemonFlags = runOptionsToDaemonFlags(options.runOptions);
  const { ensureDaemonsAndEnqueue } = await import("./client.js");
  const deriveItemId = wf.config.deriveItemId
    ? (item: unknown) => {
        const { cleaned } = splitPrefilled(item);
        return wf.config.deriveItemId?.(cleaned) ?? "";
      }
    : undefined;
  emitCoordinator(plan);
  await ensureDaemonsAndEnqueue(
    wf,
    queuedInputs,
    daemonFlags,
    {
      trackerDir,
      priority: options.priority,
      ...(effectiveParentRunId ? { parentRunId: effectiveParentRunId } : {}),
      ...(deriveItemId ? { deriveItemId } : {}),
      ...(supersedePriorRuns
        ? {
            onPreparedItems: async (prepared) => {
              try {
                await supersedePriorRuns(
                  prepared.map((p) => ({ itemId: p.itemId, runId: p.runId })),
                );
              } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                const itemIds = prepared.map((p) => p.itemId).join(", ");
                log.error(
                  `enqueueFromHttp(${workflowName}): supersedePriorRuns failed for items [${itemIds}] — refusing to enqueue a duplicate run: ${message}`,
                );
                throw new Error(
                  `supersedePriorRuns failed for workflow '${workflowName}' (items: ${itemIds}): ${message}`,
                  { cause: err },
                );
              }
            },
          }
        : {}),
      onPreEmitPending: (item, runId, parent, id) => emitPending(plan, item, runId, parent, id),
      onPreEmitFailed: (item, runId, error, id) => emitFailure(plan, item, runId, error, id),
    },
  );
}

function emitCoordinator(plan: DispatchPlan) {
  const { wf, operationCoordinatorRunId, effectiveInputs, now, batchDisplayOrdinal, resolvedTrackerDir } = plan;
  if (operationCoordinatorRunId) {
    const coordinatorItemId = `input-run-${operationCoordinatorRunId.slice(0, 8)}`;
    const coordinatorTraceId = buildTraceId({
      code: wf.code,
      runId: operationCoordinatorRunId,
      at: new Date(now),
    });
    const { cleaned: coordinatorInput } = splitPrefilled(effectiveInputs[0]);
    const coordinatorQueueRowKind = resolveQueueRowKindFromValue(
      wf.queueRowKind,
      coordinatorInput,
      wf.config.name,
    );
    const coordinatorData: StampedData = {
      archetype: "operation",
      queueRowKind: coordinatorQueueRowKind,
      __id: coordinatorItemId,
      __traceId: coordinatorTraceId,
      ...(batchDisplayOrdinal !== undefined
        ? { batchDisplayOrdinal: String(batchDisplayOrdinal) }
        : {}),
    };
    emitTrackerRow(
      {
        workflow: wf.config.name,
        timestamp: now,
        id: coordinatorItemId,
        runId: operationCoordinatorRunId,
        status: "pending",
        data: coordinatorData,
      },
      resolvedTrackerDir,
    );
  }
}

function emitPending(plan: DispatchPlan, item: unknown, runId: string, passedParentRunId: string | undefined, itemId: string) {
  const { wf, effectiveParentRunId, batchDisplayOrdinal, now, options, resolvedTrackerDir } = plan;
  const stampedParentRunId = passedParentRunId ?? effectiveParentRunId;
  const data = buildHttpPendingData(wf, item, stampedParentRunId, runId);
  if (options.rerunOf) {
    data.__retriedFrom = options.rerunOf;
  }
  if (batchDisplayOrdinal !== undefined) {
    data.batchDisplayOrdinal = String(batchDisplayOrdinal);
  }
  const id = itemId;
  const input =
    item && typeof item === "object" && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : undefined;
  emitTrackerRow(
    {
      workflow: wf.config.name,
      timestamp: now,
      id,
      runId,
      status: "pending",
      data,
      ...(stampedParentRunId ? { parentRunId: stampedParentRunId } : {}),
      ...(input ? { input } : {}),
    },
    resolvedTrackerDir,
  );
}

function emitFailure(plan: DispatchPlan, item: unknown, runId: string, error: string, itemId: string) {
  const { wf, effectiveParentRunId, batchDisplayOrdinal, resolvedTrackerDir } = plan;
  const data = buildHttpPendingData(wf, item, effectiveParentRunId, runId);
  if (batchDisplayOrdinal !== undefined) {
    data.batchDisplayOrdinal = String(batchDisplayOrdinal);
  }
  const id = itemId;
  emitTrackerRow(
    {
      workflow: wf.config.name,
      timestamp: new Date().toISOString(),
      id,
      runId,
      status: "failed",
      data,
      ...(effectiveParentRunId ? { parentRunId: effectiveParentRunId } : {}),
      error: `Spawn failed before enqueue: ${error}`,
    },
    resolvedTrackerDir,
  );
}

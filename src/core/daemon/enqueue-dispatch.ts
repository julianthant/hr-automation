/**
 * Generic enqueue dispatcher for the dashboard's `POST /api/enqueue`
 * endpoint. Resolves a workflow name, validates each input through the
 * workflow's Zod schema, then delegates to `ensureDaemonsAndEnqueue` with
 * a generic `onPreEmitPending` that writes a `pending` tracker row per
 * item so the dashboard queue populates instantly (before the daemon's
 * Duo completes).
 *
 * Older per-workflow adapters (`runSeparationCli`, etc.) have their own
 * hand-rolled `onPreEmitPending` bodies and are kept for internal callers.
 * This dispatcher is the public dashboard path: adding a new input-run
 * workflow requires registering it in `workflow-loaders.ts`, the shared
 * dashboard run-surface allowlist, and the frontend input-run registry; no
 * workflow-specific backend wiring.
 */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { loadWorkflow } from "../workflow-loaders.js";
import { runOptionsToDaemonFlags, type RunOptions } from "@hr-automation/contracts/run-options";
import type { RegisteredWorkflow } from "../kernel/types.js";
import { splitPrefilled } from "../kernel/workflow.js";
import { buildPendingTrackerData } from "../pending-data.js";
import { deriveRowArchetype, resolveArchetype } from "@hr-automation/domain/row-archetype";
import { resolveQueueRowKindFromValue } from "@hr-automation/domain/queue-row-kind";
import { buildTraceId } from "@hr-automation/domain/queue-trace-id";
import { allocateLowestBatchDisplayOrdinal } from "@hr-automation/tracker/batch-display-ordinal";
import { DEFAULT_DIR, emitTrackerRow, type StampedData } from "@hr-automation/tracker/jsonl";
import { KeyedMutex } from "../../utils/keyed-mutex.js";
import { log } from "@hr-automation/tracker/log";

/**
 * Serializes the supersede→enqueue critical section per workflow so two
 * concurrent input runs for the SAME item can't both go live.
 *
 * The race: `supersedePriorRuns` lists prior active runs then cancels them
 * (read-then-cancel, no lock), and `enqueueTasks` only adopts a row on an exact
 * `(workflow, itemId, runId)` match — so a fresh runId always writes a NEW row.
 * Two enqueues interleaving at their await points can therefore each observe
 * "no prior run" and both write a live root task for one person. Holding a
 * per-workflow lock across `ensureDaemonsAndEnqueue` (which fires supersede in
 * `onPreparedItems` and then writes the task) makes the second enqueue observe
 * the first's committed run and cancel it — only the latest run survives.
 *
 * Keyed per WORKFLOW (not per item): this is a single-operator dashboard, input
 * runs are low-volume and complete in ms, so serializing a workflow's input-run
 * enqueues is cheap and sidesteps having to derive item ids up front (a
 * per-item lock set risks partial-overlap deadlocks). Only the supersede-guarded
 * `/api/enqueue` path takes the lock; delegated / fan-out enqueues that call
 * `ensureDaemonsAndEnqueue` directly (no `supersedePriorRuns`) are unaffected.
 */
const enqueueSupersedeMutex = new KeyedMutex();

export interface EnqueueHttpResult {
  ok: boolean;
  workflow: string;
  enqueued: number;
  error?: string;
}

/** Options for {@link enqueueFromHttp} (queue dir + optional batch / delegation id). */
export interface EnqueueFromHttpOptions {
  priority?: number;
  rerunOf?: string;
  trackerDir?: string;
  /** Stamps every queued item + pre-emitted tracker rows with this parent run id. */
  parentRunId?: string;
  /**
   * Operator-chosen run options (Automation-workers setting). Mapped to daemon
   * spawn flags via `runOptionsToDaemonFlags` — Auto/`1` → no flags (reuse or
   * spawn one); `N > 1` → `{ parallel: N }` (ensure ≥N daemons alive). See
   * `src/domain/run-options.ts`.
   */
  runOptions?: RunOptions;
  /**
   * Control-plane callback that enforces "one active run per queue row":
   * cancel any prior non-terminal run for the items about to be enqueued. Fired
   * from the kernel's `onPreparedItems` hook — after stable itemIds/runIds are
   * assigned but BEFORE the new pending row and task are written, so it sees
   * only prior runs (`exceptRunIds` carries the new runIds as belt-and-braces).
   *
   * Injected (not implemented here) because the cancellation reaches into the
   * control layer (`src/control/ops/supersede.ts`), which `src/core/` must not
   * import. The dashboard `/api/enqueue` route supplies it; delegated /
   * batch-fan-out enqueue paths that call `ensureDaemonsAndEnqueue` directly do
   * NOT, so an operation's members are never superseded. Fail loud: a thrown
   * supersede failure blocks the new enqueue (no pending row / task row is
   * written — see the `onPreparedItems` wiring below) instead of risking two
   * runs against the same entity.
   */
  supersedePriorRuns?: (
    items: Array<{ itemId: string; runId: string }>,
  ) => Promise<void> | void;
}

export interface EnqueueValidateResult {
  ok: boolean;
  error?: string;
}

/**
 * Synchronous pre-validation: resolves the workflow name + runs every
 * input through the workflow's Zod schema. Used by the HTTP handler to
 * return 400 before fire-and-forgetting the spawn phase. Kept separate
 * from `enqueueFromHttp` so the handler can surface validation errors
 * synchronously instead of swallowing them in a background task.
 */
export async function validateEnqueueRequest(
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

/**
 * Shape tracker row `data` from an arbitrary input object. Only primitive
 * top-level fields are carried over — nested objects collapse to their
 * JSON form, which matches how legacy adapters serialize identifiers
 * (e.g. separations stores `{docId}` as a string). Skips undefined/null.
 */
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

/**
 * Tracker-row `data` for an enqueued input, hoisting any `prefilledData`
 * channel onto the top level so edit-and-resume values surface in the
 * dashboard's detail grid + EditDataTab. Mirrors the shape written by
 * `onPreEmitPending` so downstream "failed" rows (e.g. orphan-queue cleanup
 * paths) don't overwrite the richer pending-row `data` with a stripped-down
 * blob that hides the user's edits behind an opaque `prefilledData` JSON.
 *
 * Base input keys (e.g. `docId`) win on collision since they're the
 * canonical identifiers. Strips `prefilledData` from the output — it's a
 * kernel channel, not a user-facing field.
 */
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

/**
 * Full pending-row data for dashboard-sourced enqueue requests. This layers
 * the generic serialized input with the same workflow hooks the kernel uses
 * for in-process/batch pending rows (`initialData`, `operatorSubject`,
 * `getName`, and `getId`), so the UI path does not lose stable labels while
 * auth is still waiting.
 */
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

/**
 * Validate + enqueue HTTP-sourced inputs. Thin wrapper over
 * `ensureDaemonsAndEnqueue` — returns `{ok:false, error}` on any failure
 * so the HTTP handler can map to an appropriate status code.
 */
export async function enqueueFromHttp(
  workflowName: string,
  inputs: unknown[],
  trackerDirOrOptions?: string | EnqueueFromHttpOptions,
): Promise<EnqueueHttpResult> {
  const trackerDir =
    typeof trackerDirOrOptions === "string"
      ? trackerDirOrOptions
      : trackerDirOrOptions?.trackerDir;
  const parentRunId =
    typeof trackerDirOrOptions === "object" && trackerDirOrOptions
      ? trackerDirOrOptions.parentRunId
      : undefined;
  const runOptions =
    typeof trackerDirOrOptions === "object" && trackerDirOrOptions
      ? trackerDirOrOptions.runOptions
      : undefined;
  const supersedePriorRuns =
    typeof trackerDirOrOptions === "object" && trackerDirOrOptions
      ? trackerDirOrOptions.supersedePriorRuns
      : undefined;
  const daemonFlags = runOptionsToDaemonFlags(runOptions);

  if (!Array.isArray(inputs) || inputs.length === 0) {
    return { ok: false, workflow: workflowName, enqueued: 0, error: "inputs must be a non-empty array" };
  }

  const wf = await loadWorkflow(workflowName);
  if (!wf) {
    return { ok: false, workflow: workflowName, enqueued: 0, error: `unknown workflow: ${workflowName}` };
  }

  const resolvedTrackerDir = trackerDir ?? DEFAULT_DIR;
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

  let effectiveParentRunId = parentRunId;
  let operationCoordinatorRunId: string | undefined;
  let batchDisplayOrdinal: number | undefined;
  // A multi-item input run is always an operation coordinator. Some workflows
  // (oath-signature) opt to wrap a SINGLE-item input run too via
  // `delegation.alwaysOperationInputRun`, so they never produce a standalone single
  // row. Only applies to direct input runs (no parentRunId) — delegated
  // fan-out rows already carry one.
  const forcesInputRunOperation =
    wf.config.runtimePolicy?.delegation?.alwaysOperationInputRun === true;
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

  // Fail-fast schema validation here (ensureDaemonsAndEnqueue also does this,
  // but surfacing it early lets us return 400 with a precise message instead
  // of a generic 500 for schema mismatches).
  for (const input of queuedInputs) {
    // Strip the kernel-level prefilledData channel before validating so
    // strict()-mode workflow schemas don't reject it as unknown. The
    // channel rides through to the daemon via the SQLite task input (also
    // mirrored in JSONL audit) and the kernel re-strips at handler-invocation
    // time — see splitPrefilled in src/core/workflow.ts.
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

  const { ensureDaemonsAndEnqueue } = await import("./client.js");
  const now = new Date().toISOString();
  const deriveItemId = wf.config.deriveItemId
    ? (item: unknown) => {
        const { cleaned } = splitPrefilled(item);
        return wf.config.deriveItemId?.(cleaned) ?? "";
      }
    : undefined;

  // The supersede → pre-emit → enqueue sequence must be atomic per workflow so
  // two concurrent input runs for the same item can't both survive (see
  // `enqueueSupersedeMutex`). Wrap it in a closure and run it under the lock
  // only when the supersede guard is active; unguarded delegated/fan-out
  // enqueues run it inline.
  const runEnqueue = async (): Promise<void> => {
    if (operationCoordinatorRunId) {
      const coordinatorItemId = `input-run-${operationCoordinatorRunId.slice(0, 8)}`;
      const coordinatorTraceId = buildTraceId({
        code: wf.code,
        runId: operationCoordinatorRunId,
        at: new Date(now),
      });
      // Derive the coordinator's queueRowKind from the workflow's inputSubject
      // (via the normalized `wf.queueRowKind` resolver — the same field the
      // per-member pending rows resolve through in `buildHttpPendingData`),
      // rather than hardcoding "person". For a resolver-kind workflow
      // (e.g. oath-signature: pdf→file, eid→person) this lets a non-person
      // coordinator render its file/catalog label instead of an empty
      // person-anchor title. Resolve against the cleaned first input.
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

    await ensureDaemonsAndEnqueue(
      wf,
      queuedInputs,
      daemonFlags,
      {
        trackerDir,
        priority: typeof trackerDirOrOptions === "object" ? trackerDirOrOptions.priority : undefined,
        ...(effectiveParentRunId ? { parentRunId: effectiveParentRunId } : {}),
        ...(deriveItemId ? { deriveItemId } : {}),
        // Enforce "one active run per queue row": cancel prior non-terminal
        // runs for these items before the new pending row / task are written.
        // Fires here (after stable itemIds/runIds, before pre-emit + enqueue)
        // so the supersede query sees only prior runs. Fail loud — a
        // supersede failure means a prior run for this item may still be
        // active, so it must BLOCK the new enqueue rather than risk two runs
        // transacting the same entity. Throwing here propagates through
        // `ensureDaemonsAndEnqueue`'s `onPreparedItems` call (client.ts),
        // which fires before any pending row / task row is written, and is
        // caught by the outer try/catch below — returning {ok:false, error}
        // instead of enqueuing a duplicate.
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
        onPreEmitPending: (item, runId, passedParentRunId, itemId) => {
          /** Pending + spawn-failure rows share stamp; `??` tolerates enqueue-client vs HTTP-option drift. */
          const stampedParentRunId = passedParentRunId ?? effectiveParentRunId;
          const data = buildHttpPendingData(wf, item, stampedParentRunId, runId);
          if (typeof trackerDirOrOptions === "object" && trackerDirOrOptions.rerunOf) {
            data.__retriedFrom = trackerDirOrOptions.rerunOf;
          }
          if (batchDisplayOrdinal !== undefined) {
            data.batchDisplayOrdinal = String(batchDisplayOrdinal);
          }
          const id = itemId;
          // Persist the original input verbatim on the pending row so the
          // dashboard's retry / edit-and-resume features can reconstruct
          // the call without per-workflow input-shaping logic. See the
          // `input` field on `TrackerEntry` in src/tracker/jsonl.ts.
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
        },
        onPreEmitFailed: (item, runId, error, itemId) => {
          // Pre-emit succeeded but spawn-or-enqueue failed; the dashboard
          // already shows a `pending` row for this runId and there's no
          // queue-file entry for the orphan sweep to clean up. Write a
          // matching `failed` row so the row terminates instead of
          // becoming a ghost. Use the same data-shape helper as the
          // pending emit so prefilledData (edit-and-resume) values stay
          // visible on the failed row.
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
        },
      },
    );
  };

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

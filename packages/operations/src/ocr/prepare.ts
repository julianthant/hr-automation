import { randomUUID } from "node:crypto";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";
import { buildTraceId, tracePrefix } from "@hr-automation/domain/queue-trace-id";
import { serializeRunOptionsForData, type RunOptions } from "@hr-automation/contracts/run-options";
import { log, withLogContext, setLogRunId } from "@hr-automation/tracker/log";
import { getFormSpec } from "@hr-automation/workflows/forms/registry";
import { operationTraceCode, runOcrOrchestrator, type OcrOrchestratorOpts } from "@hr-automation/workflows/ocr/orchestrator";
import { errorMessage } from "@hr-automation/domain/errors";
import { hasSessionLock, acquireSessionLock, releaseSessionLock } from "./lock.js";
import { OPERATION_COORDINATOR_WORKFLOWS } from "./shared.js";
import {
  enqueueI9CheckMemberTasks,
  type EnqueueI9CheckMemberTasksArgs,
  type I9CheckFanOutSummary,
} from "./i9-check-results.js";
import { clearOcrPrepareAbort, isOperatorDiscardAbortError } from "@hr-automation/services/ocr/prepare-abort";
import { runRegistry, type RunHandle } from "@hr-automation/runtime/run-registry";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { getRegisteredFile } from "@hr-automation/tracker/files/files";
import { findPriorRunsForHash } from "@hr-automation/workflows/oath-upload/duplicate-check";
import { persistOcrPrepareInput } from "@hr-automation/tracker/state/ocr-prepare-input-store";
import { OcrPrepareInputSchema, type PrepareInput } from "./prepare-contract.js";

const WORKFLOW = "ocr";

export type { PrepareInput } from "./prepare-contract.js";

export interface PrepareResponse {
  kind: "accepted" | "invalid" | "conflict" | "failed";
  value:
    | { ok: true; sessionId: string; runId: string; parentRunId?: string }
    | { ok: false; duplicate: true; priorTicket: string; error: string }
    | { ok: false; error: string };
}

export interface PriorOathUploadTicket {
  ticketNumber: string;
  sessionId: string;
  pdfOriginalName: string;
}

export interface PrepareHandlerOpts {
  trackerDir?: string;
  runOrchestrator?: (input: import("@hr-automation/workflows/ocr/schema").OcrInput, opts: OcrOrchestratorOpts) => Promise<void>;
  enqueueOathUploadAtPrepare?: (
    args: OathUploadPrepareEnqueueArgs,
  ) => Promise<{ runId: string; traceId?: string } | undefined>;
  findPriorOathUploadTicket?: (
    args: { pdfFileId?: string; trackerDir?: string },
  ) => PriorOathUploadTicket | undefined;
  enqueueI9CheckMemberTasks?: (
    args: EnqueueI9CheckMemberTasksArgs,
  ) => Promise<I9CheckFanOutSummary>;
}

export interface OathUploadPrepareEnqueueArgs {
  sessionId: string;
  pdfOriginalName: string;
  pdfFileId?: string;
  dryRun?: boolean;
  trackerDir?: string;
  runOptions?: RunOptions;
}

export function buildOcrPrepareHandler(
  opts: PrepareHandlerOpts = {},
): (input: PrepareInput) => Promise<PrepareResponse> {
  const trackerDir = opts.trackerDir;
  const runOrch = opts.runOrchestrator ?? runOcrOrchestrator;

  return async (rawInput) => {
    const parsedInput = OcrPrepareInputSchema.safeParse(rawInput);
    if (!parsedInput.success) {
      return {
        kind: "invalid",
        value: { ok: false, error: `Invalid OCR prepare input: ${parsedInput.error.message}` },
      };
    }
    const input = parsedInput.data;
    const spec = getFormSpec(input.formType);
    if (!spec) {
      return { kind: "invalid", value: { ok: false, error: `Unknown formType "${input.formType}"` } };
    }
    if (input.isReupload && (!input.sessionId || !input.previousRunId)) {
      return {
        kind: "invalid",
        value: { ok: false, error: "Reupload requires sessionId and previousRunId" },
      };
    }
    if (spec.rosterMode === "required" && input.rosterMode === "existing" && !input.rosterPath) {
      return {
        kind: "invalid",
        value: { ok: false, error: 'rosterMode="existing" requires rosterPath' },
      };
    }

    const isOathUploadTargetUp = !input.isReupload && input.targetWorkflow === "oath-upload";
    if (isOathUploadTargetUp) {
      const findPrior = opts.findPriorOathUploadTicket ?? defaultFindPriorOathUploadTicket;
      let prior: PriorOathUploadTicket | undefined;
      try {
        prior = findPrior({ pdfFileId: input.pdfFileId, trackerDir });
      } catch (error) {
        return {
          kind: "failed",
          value: {
            ok: false,
            error: `Oath Upload duplicate check failed; no task was launched: ${errorMessage(error)}`,
          },
        };
      }
      if (prior) {
        log.warn(
          `[ocr-http] prepare: refusing duplicate oath-upload — PDF already filed ticket ${prior.ticketNumber} (session ${prior.sessionId})`,
        );
        return {
          kind: "conflict",
          value: {
            ok: false,
            duplicate: true,
            priorTicket: prior.ticketNumber,
            error: `This PDF was already filed under ticket ${prior.ticketNumber}. Re-uploading would file a duplicate — no new ticket was created.`,
          },
        };
      }
    }

    const sessionId = input.sessionId ?? randomUUID();
    if (hasSessionLock(sessionId)) {
      return {
        kind: "conflict",
        value: { ok: false, error: `Session ${sessionId} already has a prepare in flight` },
      };
    }
    acquireSessionLock(sessionId);

    const runId = randomUUID();
    try {
      persistOcrPrepareInput(openControlDb({ trackerDir }), {
        sessionId,
        runId,
        input: { ...input, sessionId },
      });
    } catch (error) {
      releaseSessionLock(sessionId);
      return {
        kind: "failed",
        value: {
          ok: false,
          error: `OCR prepare input could not be persisted; no run was launched: ${errorMessage(error)}`,
        },
      };
    }

    const wantsOperationRow =
      !input.isReupload &&
      input.targetWorkflow !== undefined &&
      OPERATION_COORDINATOR_WORKFLOWS.has(input.targetWorkflow);
    const isOathUploadTarget = !input.isReupload && input.targetWorkflow === "oath-upload";
    let operationRunId: string | undefined;
    let operationRef: { workflow: string; id: string; runId: string; baseData: Record<string, string> } | undefined;
    if (wantsOperationRow) {
      operationRunId = randomUUID();
      const operationItemId = `ocr-prep-${sessionId}`;
      const operationTraceId = buildTraceId({
        code: operationTraceCode(input.targetWorkflow) ?? spec.traceCode ?? "oc",
        runId: operationRunId,
        at: new Date(),
      });
      const baseData: Record<string, string> = {
        archetype: "operation",
        mode: "prepare",
        formType: input.formType,
        queueRowKind: "file",
        pdfOriginalName: input.pdfOriginalName,
        ...(input.pdfFileId ? { pdfFileId: input.pdfFileId } : {}),
        ocrRunId: runId,
        ocrSessionId: sessionId,
        operationWorkflow: input.targetWorkflow!,
        operationKind: input.formType,
        operationRunId,
        __id: operationItemId,
        __traceId: operationTraceId,
        ...serializeRunOptionsForData(input.runOptions),
        ...(input.dryRun ? { dryRun: "true" } : {}),
      };
      operationRef = {
        workflow: input.targetWorkflow!,
        id: operationItemId,
        runId: operationRunId,
        baseData,
      };
    }
    const logOnCoordinator = (
      message: string,
      event: "operation:created" | "operation:ocr-status" | "operation:approved" | "operation:discarded",
    ): void => {
      if (!operationRef) return;
      const ref = operationRef;
      void withLogContext(ref.workflow, ref.id, async () => {
        setLogRunId(ref.runId);
        log.step({ message, event, category: "operator" });
      }, trackerDir);
    };
    const emitOperationRow = (
      ocrStatus: string,
      ocrStep: string,
      rowStatus: "running" | "failed" | "done" = "running",
      rowStep = "ocr-prep",
      error?: string,
    ): void => {
      if (!operationRef) return;
      emitTrackerRow(
        {
          workflow: operationRef.workflow,
          timestamp: new Date().toISOString(),
          id: operationRef.id,
          runId: operationRef.runId,
          status: rowStatus,
          step: rowStep,
          data: { ...operationRef.baseData, archetype: "operation", ocrStatus, ocrStep },
          ...(error ? { error } : {}),
        },
        trackerDir,
      );
      logOnCoordinator(`OCR ${ocrStatus} · ${ocrStep}`, "operation:ocr-status");
    };
    if (operationRef) {
      logOnCoordinator(
        `Operation created — OCR delegated (target: ${operationRef.workflow})`,
        "operation:created",
      );
    }
    emitOperationRow("running", "preparing");

    if (input.isReupload && input.previousRunId) {
      const supersededRow = findLatestEntryForPredicate({
        workflow: WORKFLOW,
        trackerDir,
        lookbackDays: 7,
        predicate: (e) => e.id === sessionId && e.runId === input.previousRunId,
      });
      const supersededArchetype = supersededRow ? resolveRowArchetype(supersededRow) : "operation";
      emitTrackerRow(
        {
          workflow: WORKFLOW,
          timestamp: new Date().toISOString(),
          id: sessionId,
          runId: input.previousRunId,
          status: "failed",
          step: "superseded",
          data: { archetype: supersededArchetype },
        },
        trackerDir,
      );
    }

    const controller = new AbortController();
    const runHandle: RunHandle = {
      runId,
      itemId: sessionId,
      workflow: WORKFLOW,
      controller,
      startedAt: Date.now(),
      source: "in-process",
    };
    runRegistry.register(runHandle);

    void (async () => {
      let delegationParentRunId = operationRunId;
      let delegationRootTracePrefix = operationRef
        ? tracePrefix(operationRef.baseData.__traceId)
        : undefined;
      try {
        if (isOathUploadTarget) {
          const enqueueOathUpload =
            opts.enqueueOathUploadAtPrepare ?? defaultEnqueueOathUploadAtPrepare;
          const born = await enqueueOathUpload({
            sessionId,
            pdfOriginalName: input.pdfOriginalName,
            ...(input.pdfFileId ? { pdfFileId: input.pdfFileId } : {}),
            ...(input.dryRun ? { dryRun: input.dryRun } : {}),
            ...(trackerDir !== undefined ? { trackerDir } : {}),
            ...(input.runOptions ? { runOptions: input.runOptions } : {}),
          });
          delegationParentRunId = born?.runId;
          delegationRootTracePrefix = born?.traceId ? tracePrefix(born.traceId) : undefined;
          if (!delegationParentRunId) {
            log.error(
              `[ocr-http] prepare: oath-upload task was not created for session ${sessionId} — aborting OCR (nothing would consume the approval / file the ticket)`,
            );
            emitTrackerRow(
              {
                workflow: "oath-upload",
                timestamp: new Date().toISOString(),
                id: sessionId,
                runId,
                status: "failed",
                step: "ocr-prep-failed",
                data: {
                  archetype: "single",
                  queueRowKind: "file",
                  pdfOriginalName: input.pdfOriginalName,
                  ...(input.pdfFileId ? { pdfFileId: input.pdfFileId } : {}),
                  sessionId,
                  ocrSessionId: sessionId,
                  uploadMode: "full",
                  __id: sessionId,
                  __traceId: buildTraceId({ code: "ou", runId, at: new Date() }),
                  ...(input.dryRun ? { dryRun: "true" } : {}),
                },
                error:
                  "Oath Upload task could not be created at upload — OCR prep aborted (no downstream task to file the ServiceNow ticket). Re-upload to retry.",
              },
              trackerDir,
            );
            return;
          }
        }
        await withLogContext(WORKFLOW, sessionId, async () => {
          setLogRunId(runId);
          await runOrch(
            {
              pdfPath: input.pdfPath,
              pdfOriginalName: input.pdfOriginalName,
              pdfFileId: input.pdfFileId,
              formType: input.formType,
              sessionId,
              rosterPath: input.rosterPath,
              rosterMode: input.rosterMode,
              previousRunId: input.previousRunId,
              dryRun: input.dryRun,
              ...(delegationParentRunId ? { parentRunId: delegationParentRunId } : {}),
              ...(wantsOperationRow || isOathUploadTarget ? { operationWorkflow: input.targetWorkflow } : {}),
              ...(input.runOptions ? { runOptions: input.runOptions } : {}),
            },
            {
              runId,
              trackerDir,
              ...(delegationRootTracePrefix ? { rootTracePrefix: delegationRootTracePrefix } : {}),
              signal: controller.signal,
              ...(operationRef
                ? {
                    onPhase: (step: string) => {
                      if (step === "awaiting-approval") {
                        emitOperationRow("awaiting-review", "awaiting-approval");
                      }
                    },
                  }
                : {}),
            },
          );
        }, trackerDir);

        if (spec.completeDelegatedRun && operationRef) {
          const fanOut = opts.enqueueI9CheckMemberTasks ?? enqueueI9CheckMemberTasks;
          try {
            const summary = await fanOut({
              sessionId,
              ocrRunId: runId,
              operation: {
                workflow: operationRef.workflow,
                runId: operationRef.runId,
                traceId: operationRef.baseData.__traceId,
              },
              ...(input.runOptions ? { runOptions: input.runOptions } : {}),
              trackerDir,
            });
            emitOperationRow("members-queued", "i9-check", "running", "i9-check");
            logOnCoordinator(
              `I-9 check fan-out — ${summary.enqueued} UCPath search task(s) queued to i9-check`
                + (summary.displayFailed > 0
                  ? `, ${summary.displayFailed} unsearchable page(s) failed loud`
                  : "")
                + `. Each person appends one row to the master retention tracker (re-runs append again).`,
              "operation:ocr-status",
            );
          } catch (fanOutErr) {
            log.error(
              `[ocr-http] i9 member fan-out failed for session ${sessionId}: ${errorMessage(fanOutErr)}`,
            );
            emitOperationRow("failed", "results-failed", "failed", "i9-check-failed");
          }
        }
      } catch (err) {
        log.error(`[ocr-http] orchestrator threw: ${errorMessage(err)}`);
        if (isOperatorDiscardAbortError(err)) {
          if (controller.signal.aborted) {
            emitOcrCancelledRow(sessionId, runId, trackerDir);
            emitOperationRow("cancelled", "cancelled", "failed", "ocr-cancelled");
          }
        } else {
          emitOperationRow("failed", "failed", "failed", "ocr-failed", errorMessage(err));
        }
      } finally {
        runRegistry.unregister(runId);
        clearOcrPrepareAbort(sessionId, runId);
        releaseSessionLock(sessionId);
      }
    })();

    return {
      kind: "accepted",
      value: {
        ok: true,
        sessionId,
        runId,
        ...(operationRunId ? { parentRunId: operationRunId } : {}),
      },
    };
  };
}

function isFiledOathUploadTicket(ticketNumber: string | undefined): ticketNumber is string {
  return typeof ticketNumber === "string" && /^HRC\d/i.test(ticketNumber);
}

function defaultFindPriorOathUploadTicket(args: {
  pdfFileId?: string;
  trackerDir?: string;
}): PriorOathUploadTicket | undefined {
  if (!args.pdfFileId) throw new Error("oath-upload duplicate check requires pdfFileId");
  let sha256: string | undefined;
  let controlDb: ReturnType<typeof openControlDb> | undefined;
  try {
    controlDb = openControlDb({ trackerDir: args.trackerDir });
    const registered = getRegisteredFile(controlDb.db, args.pdfFileId);
    sha256 = registered?.sha256;
  } finally {
    controlDb?.close();
  }
  if (!sha256) throw new Error(`registered file ${args.pdfFileId} has no SHA-256 content hash`);
  const priors = findPriorRunsForHash({ hash: sha256, trackerDir: args.trackerDir, requireIndex: true });
  const filed = priors.find((p) => isFiledOathUploadTicket(p.ticketNumber));
  if (!filed) return undefined;
  return {
    ticketNumber: filed.ticketNumber!,
    sessionId: filed.sessionId,
    pdfOriginalName: filed.pdfOriginalName,
  };
}

function emitOcrCancelledRow(sessionId: string, runId: string, trackerDir: string | undefined): void {
  const prior = findLatestEntryForPredicate({
    workflow: WORKFLOW,
    trackerDir,
    lookbackDays: 7,
    predicate: (e) => e.id === sessionId && e.runId === runId,
  });
  emitTrackerRow(
    {
      workflow: WORKFLOW,
      timestamp: new Date().toISOString(),
      id: sessionId,
      runId,
      ...(prior?.parentRunId ? { parentRunId: prior.parentRunId } : {}),
      status: "failed",
      step: "cancelled",
      data: { ...(prior?.data ?? {}), archetype: prior ? resolveRowArchetype(prior) : "preview" },
      error: "Cancelled by user",
    },
    trackerDir,
  );
}

async function defaultEnqueueOathUploadAtPrepare(
  args: OathUploadPrepareEnqueueArgs,
): Promise<{ runId: string; traceId?: string } | undefined> {
  const { ensureDaemonsAndEnqueue } = await import("@hr-automation/runtime/daemon/client");
  const { loadWorkflow } = await import("@hr-automation/workflows/catalog");
  const wf = await loadWorkflow("oath-upload");
  if (!wf) {
    log.error("[ocr-http] prepare: oath-upload workflow not loadable — cannot create the upload row");
    return undefined;
  }
  const itemId = args.sessionId;
  const oathUploadInput: Record<string, unknown> = {
    sessionId: args.sessionId,
    pdfOriginalName: args.pdfOriginalName,
    ...(args.pdfFileId ? { pdfFileId: args.pdfFileId } : {}),
    mode: "full",
    ...(args.dryRun ? { dryRun: true } : {}),
  };
  let capturedRunId: string | undefined;
  let capturedTraceId: string | undefined;
  await ensureDaemonsAndEnqueue(
    wf,
    [oathUploadInput] as never,
    {},
    {
      trackerDir: args.trackerDir,
      deriveItemId: () => itemId,
      onPreEmitPending: (
        _item: unknown,
        childRunId: string,
        _parentRunId: string | undefined,
        emittedItemId: string,
      ) => {
        capturedRunId = childRunId;
        capturedTraceId = buildTraceId({ code: "ou", runId: childRunId, at: new Date() });
        emitTrackerRow(
          {
            workflow: "oath-upload",
            timestamp: new Date().toISOString(),
            id: emittedItemId,
            runId: childRunId,
            status: "pending",
            data: {
              archetype: "single",
              queueRowKind: "file",
              pdfOriginalName: args.pdfOriginalName,
              ...(args.pdfFileId ? { pdfFileId: args.pdfFileId } : {}),
              sessionId: args.sessionId,
              ocrSessionId: args.sessionId,
              uploadMode: "full",
              status: "ocr-prep",
              __id: emittedItemId,
              __traceId: capturedTraceId,
              ...serializeRunOptionsForData(args.runOptions),
              ...(args.dryRun ? { dryRun: "true" } : {}),
            },
            input: oathUploadInput,
          },
          args.trackerDir,
        );
      },
    },
  );
  return capturedRunId ? { runId: capturedRunId, traceId: capturedTraceId } : undefined;
}

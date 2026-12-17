/**
 * HTTP handlers for /api/oath-upload/*. Mirrors the dashboard OCR route
 * handler modules.
 *
 *  - check-duplicate: read-only — scans recent oath-upload JSONLs for the hash
 *  - start:           fire-and-forget runOathUploadCli (caller has already
 *                     persisted the PDF + computed hash)
 *  - cancel:          writes the cancel-request sentinel that the watcher polls
 *  - sweepStuckOathUploadRows: restart-time orphan cleanup
 */
import { randomUUID } from "node:crypto";
import { emitTrackerRow, readLatestTrackerEntriesByRunKey } from "@hr-automation/tracker/jsonl";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { errorMessage } from "@hr-automation/domain/errors";
import { log } from "@hr-automation/tracker/log";
import {
  findPriorRunsForHash,
  type PriorRunSummary,
} from "@hr-automation/workflows/oath-upload/duplicate-check";

const WORKFLOW = "oath-upload";

// ─── /api/oath-upload/check-duplicate ────────────────────────

export interface DuplicateCheckInput {
  hash: string;
  lookbackDays?: number;
}
export interface DuplicateCheckResponse {
  kind: "completed" | "invalid";
  value:
    | { ok: true; priorRuns: PriorRunSummary[] }
    | { ok: false; error: string };
}
export interface DuplicateCheckHandlerOpts {
  trackerDir?: string;
}

export function buildOathUploadDuplicateCheckHandler(
  opts: DuplicateCheckHandlerOpts = {},
): (input: DuplicateCheckInput) => Promise<DuplicateCheckResponse> {
  return async (input) => {
    if (!/^[0-9a-f]{64}$/.test(input.hash ?? "")) {
      return { kind: "invalid", value: { ok: false, error: "invalid hash" } };
    }
    const priorRuns = findPriorRunsForHash({
      hash: input.hash,
      trackerDir: opts.trackerDir,
      lookbackDays: input.lookbackDays,
    });
    return { kind: "completed", value: { ok: true, priorRuns } };
  };
}

// ─── /api/oath-upload/start ──────────────────────────────────

export interface StartInput {
  pdfPath: string;
  pdfOriginalName: string;
  pdfFileId?: string;
  pdfHash: string;
  sessionId?: string;
  mode?: "full" | "upload-only";
  dryRun?: boolean;
}
export interface StartResponse {
  kind: "accepted" | "invalid" | "failed";
  value:
    | { ok: true; sessionId: string }
    | { ok: false; error: string };
}
export interface StartHandlerOpts {
  trackerDir?: string;
  /** Test/escape-hatch override for the daemon-enqueue side effect. */
  runOathUploadCli?: (
    inputs: import("@hr-automation/workflows/oath-upload/schema").OathUploadInput[],
  ) => Promise<void>;
}

export function buildOathUploadStartHandler(
  opts: StartHandlerOpts = {},
): (input: StartInput) => Promise<StartResponse> {
  const runCli =
    opts.runOathUploadCli ??
    (async (inputs) => {
      const { runOathUploadCli } = await import(
        "@hr-automation/workflows/oath-upload"
      );
      await runOathUploadCli(inputs);
    });
  return async (input) => {
    if (!input.pdfPath || !input.pdfOriginalName) {
      return { kind: "invalid", value: { ok: false, error: "Missing pdfPath/pdfOriginalName" } };
    }
    if (!/^[0-9a-f]{64}$/.test(input.pdfHash ?? "")) {
      return { kind: "invalid", value: { ok: false, error: "invalid pdfHash" } };
    }
    const mode = input.mode ?? "upload-only";
    if (mode !== "full" && mode !== "upload-only") {
      return { kind: "invalid", value: { ok: false, error: "invalid mode" } };
    }
    if (mode === "full") {
      return {
        kind: "invalid",
        value: { ok: false, error: "full oath-upload runs must start via /api/ocr/prepare" },
      };
    }
    const sessionId = input.sessionId ?? randomUUID();
    void runCli([
      {
        pdfPath: input.pdfPath,
        pdfOriginalName: input.pdfOriginalName,
        pdfFileId: input.pdfFileId,
        sessionId,
        pdfHash: input.pdfHash,
        mode,
        dryRun: input.dryRun,
      },
    ]).catch((err) =>
      log.error(`[oath-upload-http] runOathUploadCli threw: ${errorMessage(err)}`),
    );
    return { kind: "accepted", value: { ok: true, sessionId } };
  };
}

// ─── /api/oath-upload/cancel ─────────────────────────────────

export interface CancelInput {
  sessionId: string;
  runId?: string;
  reason?: string;
}
export interface CancelResponse {
  kind: "completed" | "invalid";
  value: { ok: boolean; error?: string };
}
export interface CancelHandlerOpts {
  trackerDir?: string;
}

export function buildOathUploadCancelHandler(opts: CancelHandlerOpts = {}) {
  return async (input: CancelInput): Promise<CancelResponse> => {
    if (!input.sessionId) {
      return { kind: "invalid", value: { ok: false, error: "Missing sessionId" } };
    }
    const runId =
      input.runId ?? findLatestRunIdForSession(input.sessionId, opts.trackerDir) ?? "";
    if (!runId) {
      return {
        kind: "invalid",
        value: { ok: false, error: "no active oath-upload row for sessionId" },
      };
    }
    // oath-upload is a top-level single row — inherit from the latest
    // row so we don't accidentally flip its archetype.
    const priorOathRow = findLatestEntryForPredicate({
      workflow: WORKFLOW,
      trackerDir: opts.trackerDir ?? ".tracker",
      lookbackDays: 7,
      predicate: (e) => e.id === input.sessionId && e.runId === runId,
    });
    const oathArchetype = priorOathRow ? resolveRowArchetype(priorOathRow) : "single";
    emitTrackerRow(
      {
        workflow: WORKFLOW,
        timestamp: new Date().toISOString(),
        id: input.sessionId,
        runId,
        status: "running",
        step: "cancel-requested",
        data: {
          archetype: oathArchetype,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      },
      opts.trackerDir,
    );
    return { kind: "completed", value: { ok: true } };
  };
}

function findLatestRunIdForSession(
  sessionId: string,
  trackerDir: string | undefined,
): string | null {
  const entry = findLatestEntryForPredicate({
    workflow: WORKFLOW,
    trackerDir: trackerDir ?? ".tracker",
    lookbackDays: 7,
    predicate: (e) => e.id === sessionId && Boolean(e.runId),
  });
  return entry?.runId ?? null;
}

// ─── Restart sweep ───────────────────────────────────────────

export function sweepStuckOathUploadRows(trackerDir: string): void {
  const latestById = readLatestTrackerEntriesByRunKey(WORKFLOW, trackerDir);
  for (const e of latestById.values()) {
    if (e.status === "pending" || e.status === "running") {
      // Inherit archetype from the swept row so the sweep marker keeps
      // the row type intact.
      const sweptArchetype = resolveRowArchetype(e);
      emitTrackerRow(
        {
          workflow: WORKFLOW,
          timestamp: new Date().toISOString(),
          id: e.id,
          ...(e.runId ? { runId: e.runId } : {}),
          ...(e.parentRunId ? { parentRunId: e.parentRunId } : {}),
          status: "failed",
          // Preserve the reached step so the step pipeline marks the failure on
          // the real phase instead of the "failed + unknown step → step 0"
          // fallback. The old `step: "swept"` sentinel matched no registered step,
          // so it triggered that fallback too (failure shown on `loading-roster`).
          // A step-less swept row (e.g. `pending`) carries no step by design.
          ...(e.step ? { step: e.step } : {}),
          error:
            "Dashboard restarted while oath-upload was in progress — please re-upload",
          data: { ...(e.data ?? {}), archetype: sweptArchetype },
        },
        trackerDir,
      );
    }
  }
}

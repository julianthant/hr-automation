import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { runOcrRetryPage, RetryPageError } from "@hr-automation/workflows/ocr/retry-page";
import { rowKey, hasRowLock, acquireRowLock, releaseRowLock } from "./lock.js";
import { buildOcrTriggerHandler } from "./trigger-handler.js";

// ─── POST /api/ocr/retry-page ─────────────────────────────────

export interface RetryPageBody {
  sessionId: string;
  runId: string;
  pageNum: number;
}
type RetryPageOkBody = { ok: true; page: number; recordsAdded: number; stillFailed: boolean };
export interface RetryPageResult {
  kind: "completed" | "invalid" | "missing" | "conflict" | "expired";
  value: RetryPageOkBody | { ok: false; error: string };
}
export interface RetryPageHandlerOpts {
  trackerDir?: string;
  runRetryPageOverride?: (input: RetryPageBody, opts: { trackerDir?: string }) => Promise<RetryPageOkBody>;
}

export function buildOcrRetryPageHandler(opts: RetryPageHandlerOpts = {}) {
  const trackerDir = opts.trackerDir;
  const handler = buildOcrTriggerHandler<RetryPageBody, RetryPageOkBody, RetryPageResult["value"]>({
    validate: (input) =>
      !input.sessionId || !input.runId || typeof input.pageNum !== "number" || input.pageNum < 1
        ? "Missing or invalid sessionId/runId/pageNum"
        : null,
    ...(opts.runRetryPageOverride
      ? { override: (input) => opts.runRetryPageOverride!(input, { trackerDir }) }
      : {}),
    run: (input) => runOcrRetryPage(input, { trackerDir }),
    onSuccess: (result) => ({
      ok: true,
      page: result.page,
      recordsAdded: result.recordsAdded,
      stillFailed: result.stillFailed,
    }),
    onError: (error) => ({ ok: false, error }),
    // RetryPageError carries a code that maps to a specific HTTP status;
    // anything else falls through to the default 400 (with a log line).
    mapError: (err) => {
      if (err instanceof RetryPageError) {
        const kind = err.code === "row-not-found" ? "missing" :
          err.code === "row-not-mutable" ? "conflict" :
          err.code === "image-missing" ? "expired" : "invalid";
        return { kind, value: { ok: false, error: err.message } };
      }
      log.error(`[ocr-http] retry-page threw: ${errorMessage(err)}`);
      return null;
    },
    lock: {
      key: (input) => rowKey(input.sessionId, input.runId),
      isHeld: hasRowLock,
      acquire: acquireRowLock,
      release: releaseRowLock,
      onLocked: () => ({ kind: "conflict", value: { ok: false, error: "Retry already in progress for this row" } }),
    },
  });
  return handler;
}

import { resolve } from "node:path";
import { validRosterUrl } from "@hr-automation/platform/web-url";
import { PATHS } from "@hr-automation/services/config";
import { errorMessage } from "@hr-automation/domain/errors";
import { log } from "@hr-automation/tracker/log";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import {
  sharepointDownloadWorkflow,
  _setPendingLandingUrl,
  _takeLastDownloadResult,
} from "./workflow.js";
import {
  SHAREPOINT_DOWNLOADS,
  getDownloadSpec,
  listDownloadIds,
  type SharePointDownloadSpec,
} from "./registry.js";
import type { SharePointDownloadInput } from "./schema.js";
import type { SharePointDownloadStatus } from "@hr-automation/domain/sharepoint-download-status";

export interface RosterDownloadResponse {
  kind: "accepted" | "invalid" | "missing" | "failed";
  value:
    | { ok: true; id: string; label: string; status: "launched" | "queued" }
    | { ok: false; error: string };
}

export interface RosterDownloadHandlerOptions {
  outDir?: string;
  runWorkflowFn?: typeof runWorkflow;
  getEnv?: (name: string) => string | undefined;
  trackerDir?: string;
}

export interface SharePointDownloadResult {
  id: string;
  label: string;
  path?: string;
  filename?: string;
}

export interface SharePointDownloadRequest {
  id: string;
  mode: "fresh" | "wait";
  parentRunId?: string;
  rootTracePrefix?: string;
  trackerDir?: string;
  itemId?: string;
}

export interface SharePointDownloadListItem {
  id: string;
  label: string;
  description?: string;
  envVar: string;
  configured: boolean;
}

interface SharePointDownloadJob {
  queueId: string;
  spec: SharePointDownloadSpec;
  url: string;
  outDir: string;
  parentRunId?: string;
  rootTracePrefix?: string;
  trackerDir?: string;
  itemId?: string;
  runWorkflowImpl: typeof runWorkflow;
  state: "queued" | "running";
  createdAt: string;
  promise: Promise<SharePointDownloadResult>;
  resolve: (result: SharePointDownloadResult) => void;
  reject: (error: unknown) => void;
}

let rosterDownloadInFlight = false;
let inFlightId: string | null = null;
let currentJob: SharePointDownloadJob | null = null;
declare const __HRAUTO_STAGED__: boolean;
const queuedJobs: SharePointDownloadJob[] = [];
let queueSeq = 0;
let lastCompletion:
  | {
      id: string;
      ts: string;
      ok: boolean;
      path?: string;
      filename?: string;
      error?: string;
    }
  | null = null;

export function _resetInFlightForTests(): void {
  rosterDownloadInFlight = false;
  inFlightId = null;
  currentJob = null;
  queuedJobs.splice(0, queuedJobs.length);
  queueSeq = 0;
  lastCompletion = null;
  _setPendingLandingUrl(null);
  _takeLastDownloadResult();
}

export function isDownloadInFlight(): boolean {
  return rosterDownloadInFlight;
}

export function getSharePointDownloadStatus(): SharePointDownloadStatus {
  return {
    inFlight: rosterDownloadInFlight,
    inFlightId,
    current: currentJob
      ? {
          queueId: currentJob.queueId,
          id: currentJob.spec.id,
          label: currentJob.spec.label,
          state: "running",
          createdAt: currentJob.createdAt,
        }
      : null,
    queued: queuedJobs.map((job) => ({
      queueId: job.queueId,
      id: job.spec.id,
      label: job.spec.label,
      state: "queued",
      createdAt: job.createdAt,
    })),
    lastCompletion,
  };
}

export function buildSharePointListHandler(
  options: { getEnv?: (name: string) => string | undefined } = {},
): () => SharePointDownloadListItem[] {
  const getEnv = options.getEnv ?? ((name: string) => process.env[name]);
  return () =>
    SHAREPOINT_DOWNLOADS.map((spec) => ({
      id: spec.id,
      label: spec.label,
      description: spec.description,
      envVar: spec.envVar,
      configured: validRosterUrl(getEnv(spec.envVar)?.trim()),
    }));
}

function resolveOutDir(
  spec: SharePointDownloadSpec,
  handlerDefaultOutDir: string,
): string {
  if (spec.outDir) return resolve(process.cwd(), spec.outDir);
  return handlerDefaultOutDir;
}

function newestQueuedOrCurrentJob(): SharePointDownloadJob | null {
  return queuedJobs[queuedJobs.length - 1] ?? currentJob;
}

function startNextQueuedJob(): void {
  if (currentJob || queuedJobs.length === 0) return;
  const next = queuedJobs.shift();
  if (!next) return;
  void startSharePointDownloadJob(next);
}

async function startSharePointDownloadJob(job: SharePointDownloadJob): Promise<void> {
  currentJob = job;
  job.state = "running";
  rosterDownloadInFlight = true;
  inFlightId = job.spec.id;
  _setPendingLandingUrl(job.url);

  try {
    const workflowInput: SharePointDownloadInput & {
      __runtimeOptions?: { rootTracePrefix: string };
    } = {
      id: job.spec.id,
      label: job.spec.label,
      url: typeof __HRAUTO_STAGED__ === "undefined" ? job.url : undefined,
      outDir: job.outDir,
      ...(job.spec.filenameBase ? { filenameBase: job.spec.filenameBase } : {}),
      ...(job.parentRunId ? { parentRunId: job.parentRunId } : {}),
      ...(job.rootTracePrefix
        ? { __runtimeOptions: { rootTracePrefix: job.rootTracePrefix } }
        : {}),
    };
    await job.runWorkflowImpl(
      sharepointDownloadWorkflow,
      workflowInput,
      {
        ...(job.itemId ? { itemId: job.itemId } : {}),
        ...(job.parentRunId ? { parentRunId: job.parentRunId } : {}),
        ...(job.trackerDir ? { trackerDir: job.trackerDir } : {}),
      },
    );
    log.success(`SharePoint download complete (${job.spec.id})`);
    const downloadResult = _takeLastDownloadResult();
    const result = {
      id: job.spec.id,
      label: job.spec.label,
      path: downloadResult?.path,
      filename: downloadResult?.filename,
    };
    lastCompletion = {
      ...result,
      ts: new Date().toISOString(),
      ok: true,
    };
    job.resolve(result);
  } catch (e) {
    const err = errorMessage(e);
    log.error(`SharePoint download failed (${job.spec.id}): ${err}`);
    _takeLastDownloadResult();
    lastCompletion = {
      id: job.spec.id,
      ts: new Date().toISOString(),
      ok: false,
      error: err,
    };
    job.reject(e);
  } finally {
    if (currentJob === job) {
      currentJob = null;
    }
    _setPendingLandingUrl(null);
    rosterDownloadInFlight = false;
    inFlightId = null;
    startNextQueuedJob();
  }
}

function queueSharePointDownloadJob(
  request: Omit<SharePointDownloadRequest, "mode">,
  options: RosterDownloadHandlerOptions,
): SharePointDownloadJob {
  const spec = getDownloadSpec(request.id);
  if (!spec) {
    throw new Error(`Unknown download id "${request.id}". Known ids: ${listDownloadIds().join(", ")}`);
  }
  const getEnv = options.getEnv ?? ((name: string) => process.env[name]);
  const url = (getEnv(spec.envVar) ?? "").trim();
  if (!validRosterUrl(url)) {
    throw new Error(`Set ${spec.envVar} to a valid HTTPS roster link without embedded credentials and restart the dashboard.`);
  }

  const defaultOutDir = options.outDir ?? PATHS.dataRostersDir;
  let resolveJob!: (result: SharePointDownloadResult) => void;
  let rejectJob!: (error: unknown) => void;
  const promise = new Promise<SharePointDownloadResult>((resolveJobPromise, rejectJobPromise) => {
    resolveJob = resolveJobPromise;
    rejectJob = rejectJobPromise;
  });
  const job: SharePointDownloadJob = {
    queueId: `spq-${++queueSeq}`,
    spec,
    url,
    outDir: resolveOutDir(spec, defaultOutDir),
    parentRunId: request.parentRunId,
    rootTracePrefix: request.rootTracePrefix,
    trackerDir: request.trackerDir ?? options.trackerDir ?? PATHS.trackerDir,
    itemId: request.itemId,
    runWorkflowImpl: options.runWorkflowFn ?? runWorkflow,
    state: currentJob ? "queued" : "running",
    createdAt: new Date().toISOString(),
    promise,
    resolve: resolveJob,
    reject: rejectJob,
  };

  if (currentJob) {
    queuedJobs.push(job);
  } else {
    void startSharePointDownloadJob(job);
  }
  return job;
}

export async function requestSharePointDownload(
  request: SharePointDownloadRequest,
  options: RosterDownloadHandlerOptions = {},
): Promise<SharePointDownloadResult> {
  if (request.mode === "wait") {
    const existing = newestQueuedOrCurrentJob();
    if (existing) return existing.promise;
    if (lastCompletion?.ok && lastCompletion.id === request.id) {
      return {
        id: lastCompletion.id,
        label: getDownloadSpec(lastCompletion.id)?.label ?? lastCompletion.id,
        path: lastCompletion.path,
        filename: lastCompletion.filename,
      };
    }
  }
  return queueSharePointDownloadJob(request, options).promise;
}

export function buildSharePointRosterDownloadHandler(
  options: RosterDownloadHandlerOptions = {},
): (input: { id?: string; parentRunId?: string }) => Promise<RosterDownloadResponse> {
  return async (input) => {
    const id = input?.id?.trim();
    if (!id) {
      return {
        kind: "invalid",
        value: {
          ok: false,
          error: `Missing "id" in request body. Known ids: ${listDownloadIds().join(", ")}`,
        },
      };
    }

    const spec = getDownloadSpec(id);
    if (!spec) {
      return {
        kind: "missing",
        value: {
          ok: false,
          error: `Unknown download id "${id}". Known ids: ${listDownloadIds().join(", ")}`,
        },
      };
    }

    const getEnv = options.getEnv ?? ((name: string) => process.env[name]);
    const url = (getEnv(spec.envVar) ?? "").trim();
    if (!validRosterUrl(url)) {
      return {
        kind: "invalid",
        value: {
          ok: false,
          error: `Set ${spec.envVar} to a valid HTTPS roster link without embedded credentials and restart the dashboard.`,
        },
      };
    }

    const wasBusy = Boolean(currentJob);
    const job = queueSharePointDownloadJob(
      { id: spec.id, parentRunId: input.parentRunId },
      { ...options, getEnv },
    );
    job.promise.catch(() => {});

    return {
      kind: "accepted",
      value: { ok: true, id: spec.id, label: spec.label, status: wasBusy ? "queued" : "launched" },
    };
  };
}

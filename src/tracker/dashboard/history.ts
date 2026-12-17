import { registerDashboardCacheReset } from "../test-caches.js";

import {
  cleanOldTrackerFiles,
  listDatesForWorkflow,
  listWorkflows,
  getRunIdOr,
  type TrackerEntry,
} from "../jsonl.js";
import {
  readVisibleEntries,
  readVisibleEntriesForDate,
  readVisibleLogEntries,
  readVisibleLogEntriesForDate,
  readVisibleRunsForId,
} from "../deletions/visible.js";
import { queryRunsForItem } from "../state/queries.js";
import { listRosters, resolveRosterDirs } from "../../services/matching/roster-loader.js";
import { log } from "../../utils/log.js";
import {
  buildRunTimelines,
  computeStepDurations,
  pickEarlier,
  pickLater,
  type StepDurationEntry,
} from "./run-timelines.js";
import { buildWorkflowsHandler } from "./workflows.js";
import { effectiveMetadata } from "../workflow-presentation/effective.js";
import { filterRetiredDashboardWorkflows } from "../../domain/dashboard-run-surfaces.js";

import type { DashboardScope } from "./scope.js";
import { buildFailuresHandler } from "./failures.js";
import { buildSearchHandler } from "./search.js";
import { buildSelectorWarningsHandler } from "./selector-warnings.js";

let lastPruneAtMs = 0;
let cachedPruneResult = { deleted: 0, sessionsCleaned: false };
const PRUNE_INTERVAL_MS = 60_000;

export function __resetPreflightThrottleForTests(): void {
  lastPruneAtMs = 0;
  cachedPruneResult = { deleted: 0, sessionsCleaned: false };
}
registerDashboardCacheReset(__resetPreflightThrottleForTests);

function entryData(deps: DashboardScope, workflow: string, id: string, runId: string, date?: string) {
  const entries = (date ? readVisibleEntriesForDate(workflow, date, deps.dir) : readVisibleEntries(workflow, deps.dir))
    .filter((entry) => entry.id === id);
  const richness = (entry: TrackerEntry): number =>
    Object.values(entry.data ?? {}).filter((value) => value != null && String(value).trim() !== "").length;
  const sorted = [...entries].sort((a, b) => {
    const richDiff = richness(b) - richness(a);
    if (richDiff !== 0) return richDiff;
    return (b.timestamp ?? "").localeCompare(a.timestamp ?? "");
  });
  const sameRun = runId ? sorted.find((entry) => entry.runId === runId) : undefined;
  const fallback = sorted[0];
  const chosen = sameRun && richness(sameRun) > 0 ? sameRun : fallback;
  return {
    ok: true,
    runId: chosen?.runId ?? null,
    timestamp: chosen?.timestamp ?? null,
    data: chosen?.data ?? {},
    source: chosen ? (chosen.runId === runId ? "active-run" : "fallback") : "none",
  };
}

function listRuns(deps: DashboardScope, workflow: string, id: string, date?: string) {
  if (deps.projectionReady && deps.stateDb && date) {
    try {
      return queryRunsForItem(deps.stateDb, { workflow, itemId: id, date });
    } catch (err) {
      log.warn(`SQLite /api/runs fallback to JSONL: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const runs = readVisibleRunsForId(workflow, id, date, deps.dir);
  const allForItem = date
    ? readVisibleEntriesForDate(workflow, date, deps.dir).filter((entry) => entry.id === id)
    : readVisibleEntries(workflow, deps.dir).filter((entry) => entry.id === id);
  const historyByRun = new Map<string, StepDurationEntry[]>();
  for (const entry of allForItem) {
    const runId = getRunIdOr(entry);
    const bucket = historyByRun.get(runId);
    const slim: StepDurationEntry = { timestamp: entry.timestamp, status: entry.status, step: entry.step };
    if (bucket) bucket.push(slim);
    else historyByRun.set(runId, [slim]);
  }

  const timelines = buildRunTimelines(allForItem);
  const allLogs = date
    ? readVisibleLogEntriesForDate(workflow, id, date, deps.dir)
    : readVisibleLogEntries(workflow, id, deps.dir);
  const logFirst = new Map<string, string>();
  const logLast = new Map<string, string>();
  for (const entry of allLogs) {
    const runId = getRunIdOr(entry);
    if (!logFirst.has(runId)) logFirst.set(runId, entry.ts);
    logLast.set(runId, entry.ts);
  }

  return runs.map((run) => {
    const timeline = timelines.get(run.runId);
    return {
      ...run,
      stepDurations: computeStepDurations(historyByRun.get(run.runId) ?? []),
      firstLogTs: pickEarlier(logFirst.get(run.runId), timeline?.earliestTrackerTs),
      lastLogTs: pickLater(logLast.get(run.runId), timeline?.latestTrackerTs),
      ...(timeline ? { runOrdinal: timeline.ordinal } : {}),
    };
  });
}

function rosters(deps: DashboardScope) {
  const merged = resolveRosterDirs(deps.dir).flatMap((dir) => listRosters(dir));
  merged.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return merged.map((roster) => ({
    filename: roster.filename,
    path: roster.path,
    bytes: roster.sizeBytes,
    modifiedAt: new Date(roster.mtimeMs).toISOString(),
  }));
}

function prune(deps: DashboardScope) {
  const now = Date.now();
  if (now - lastPruneAtMs >= PRUNE_INTERVAL_MS) {
    const deleted = cleanOldTrackerFiles(30, deps.dir);
    cachedPruneResult = { deleted, sessionsCleaned: false };
    lastPruneAtMs = now;
  }
  return cachedPruneResult;
}

export function historyQueries(deps: DashboardScope) {
  const root = deps.repoRoot ?? process.cwd();
  const data = {
    listWorkflows: () => listWorkflows(deps.dir),
    listDates: (wf: string) => listDatesForWorkflow(wf, deps.dir),
    readEntriesForDate: (wf: string, date: string) => readVisibleEntriesForDate(wf, date, deps.dir),
  };
  return {
    workflows: () => filterRetiredDashboardWorkflows(data.listWorkflows()),
    definitions: () => buildWorkflowsHandler()().map((m) => effectiveMetadata(m, root)),
    dates: data.listDates,
    entries: (workflow: string) => readVisibleEntries(workflow, deps.dir),
    entryData: entryData.bind(null, deps),
    logs: (workflow: string, id: string) => readVisibleLogEntries(workflow, id || undefined, deps.dir),
    runs: listRuns.bind(null, deps),
    rosters: () => rosters(deps),
    prune: () => prune(deps),
    search: buildSearchHandler(data),
    failures: buildFailuresHandler(data),
    warnings: buildSelectorWarningsHandler(deps.dir, {
      projectionReady: deps.projectionReady === true, stateDb: deps.stateDb,
    }),
  };
}

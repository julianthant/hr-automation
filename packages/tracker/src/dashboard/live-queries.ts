import { registerDashboardCacheReset } from "../test-caches.js";
import { readSessionEvents, type SessionEvent } from "../session-events.js";
import {
  dateLocal,
  type TrackerEntry,
} from "../jsonl.js";
import {
  readVisibleEntries,
  readVisibleEntriesForDate,
  readVisibleLogEntries,
  readVisibleLogEntriesForDate,
  isDeletedRun,
} from "../deletions/visible.js";
import {
  mapLogRowToWire,
  mapRunEventRowToWire,
  queryEntriesPayload, queryProjectionHealth, queryRunsForItem,
  querySessionEventsForRun,
  selectChildRunEntriesForCoordinator,
  selectLogsForRun,
  selectRunEventsForRun,
} from "../state/queries.js";
import { buildJsonlEventsPayload } from "./entries-payload.js";
import {
  filterLiveSessionState,
  filterEventsForRun,
  getEventSortKey,
  rebuildSessionState,
  resolveInstanceForRun,
  resolveInstanceForOperationCoordinator,
} from "./session-state.js";
import { openStateDb } from "../state/db.js";
import { log } from "../log.js";
import { getProjectionDb, type DashboardScope } from "./scope.js";
import { ttlMemoize } from "./memo.js";

async function readSessionEventsTolerant(dir: string) {
  try {
    return readSessionEvents(dir);
  } catch (err) {
    log.debug(`session events read failed: ${err instanceof Error ? err.message : String(err)}`);

    return [];
  }
}

function runEventKey(e: SessionEvent): string {
  const shot = e as SessionEvent & { step?: string | null; label?: string; kind?: string };
  const base = [e.type, e.runId ?? "", e.currentItemId ?? "", getEventSortKey(e), e.currentStep ?? "", e.system ?? "", e.sessionId ?? ""];
  const screenshotOnly = [shot.step ?? "", shot.label ?? "", shot.kind ?? ""];
  return [...base, ...screenshotOnly].join("\u0000");
}

const SESSION_STATE_TTL_MS = 1_000;

const getCachedSessionState = ttlMemoize(
  SESSION_STATE_TTL_MS,
  (dir: string) => dir,
  rebuildSessionState,
);

export function __resetSessionStateCacheForTests(): void {
  getCachedSessionState.reset();
}
registerDashboardCacheReset(__resetSessionStateCacheForTests);

export function projectionChanged(readDb: () => DashboardScope["stateDb"] | undefined, onChange?: () => void) {
  let previous: DashboardScope["stateDb"] | undefined;
  let revision = "";
  let deadline = 0;
  return () => {
    try {
      const db = readDb();
      if (!db) return true;
      const row = db.prepare("SELECT data_version, total_changes() AS local FROM pragma_data_version").get() as
        {data_version:number; local:number};
      const next = row.data_version + ":" + row.local + ":" + dateLocal();
      const now = Date.now();
      if (db === previous && next === revision && now < deadline) return false;
      if (previous && (db !== previous || next !== revision)) onChange?.();
      previous = db;
      revision = next;
      deadline = now + 5000;
      return true;
    } catch (err) {
      log.warn("SQLite change check failed, refreshing the dashboard: " + String(err));
      previous = undefined;
      return true;
    }
  };
}

const ENTRIES_PAYLOAD_TTL_MS = 1_000;

const connections = new WeakMap<DashboardScope["stateDb"], number>();
let nextConnection = 0;

function connectionKey(db: DashboardScope["stateDb"]) {
  let key = connections.get(db);
  if (key === undefined) {
    key = ++nextConnection;
    connections.set(db, key);
  }
  return key;
}

const getCachedEntriesPayload = ttlMemoize(
  ENTRIES_PAYLOAD_TTL_MS,
  (
    stateDb: Parameters<typeof queryEntriesPayload>[0],
    dir: string,
    workflow: string,
    date: string,
  ) => `${connectionKey(stateDb)}|${dir}|${workflow}|${date}`,
  (stateDb, _dir, workflow, date) =>
    queryEntriesPayload(stateDb, { workflow, date }),
);

export function __resetEntriesPayloadCacheForTests(): void {
  getCachedEntriesPayload.reset();
}
registerDashboardCacheReset(__resetEntriesPayloadCacheForTests);

function readTrackerEntriesForRunEvents(
  workflow: string,
  date: string,
  today: string,
  dir: string,
): TrackerEntry[] {
  return date && date !== today
    ? readVisibleEntriesForDate(workflow, date, dir)
    : readVisibleEntries(workflow, dir);
}

function entries(deps: DashboardScope, workflow: string, date: string) {
  const today = dateLocal();
  const stateDb = getProjectionDb(deps);
  if (stateDb) {
    try {
      return getCachedEntriesPayload(stateDb, deps.dir, workflow, date || today);
    } catch (err) {
      log.warn(
        `SQLite /events fallback to JSONL: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return buildJsonlEventsPayload(workflow, date, today, deps.dir);
}

interface RunQuery {
  workflow: string;
  date: string;
  today: string;
  itemId: string;
  runId: string;
}

function logs(deps: DashboardScope, { workflow, date, today, itemId, runId }: RunQuery) {
  if (deps.projectionReady && deps.stateDb && runId) {
    try {
      return selectLogsForRun(openStateDb(deps.dir), {
        workflow,
        trackerDate: date || today,
        itemId,
        runId,
      }).flatMap((row) => { const e = mapLogRowToWire(row); return e ? [e] : []; });
    } catch (err) {
      log.warn(
        `logs SQLite query failed (workflow=${workflow}, itemId=${itemId}, runId=${runId}): ${err instanceof Error ? err.message : String(err)} — falling back to JSONL`,
      );
    }
  }
  let entries = date && date !== today
    ? readVisibleLogEntriesForDate(workflow, itemId || undefined, date, deps.dir)
    : readVisibleLogEntries(workflow, itemId || undefined, deps.dir);
  if (runId) {
    entries = entries.filter((entry) =>
      entry.runId ? entry.runId === runId : runId.endsWith("#1"),
    );
  }
  return entries;
}

function trackerHistory(deps: DashboardScope, query: RunQuery, db?: DashboardScope["stateDb"]) {
  const { workflow, itemId, date, today, runId: requestedRunId } = query;
  let trackerEntries: TrackerEntry[] = [];
  let usedTrackerSqlite = Boolean(db);
  if (db) {
    try {
      trackerEntries = selectRunEventsForRun(db, {
        workflow,
        trackerDate: date || today,
        ...(itemId ? { itemId } : {}),
        runId: requestedRunId,
      }).flatMap((row) => { const e = mapRunEventRowToWire(row); return e ? [e] : []; });

      if (
        requestedRunId &&
        resolveInstanceForRun(trackerEntries, requestedRunId) === undefined
      ) {
        const childEntries = selectChildRunEntriesForCoordinator(db, requestedRunId);
        if (childEntries.length > 0) {
          trackerEntries = [...trackerEntries, ...childEntries];
        }
      }
    } catch (err) {
      usedTrackerSqlite = false;
      log.warn(
        `run-events tracker SQLite query failed (workflow=${workflow}, runId=${requestedRunId}): ${err instanceof Error ? err.message : String(err)} — falling back to JSONL`,
      );
    }
  }
  if (!usedTrackerSqlite) {
    try {
      trackerEntries = readTrackerEntriesForRunEvents(workflow, date, today, deps.dir);
    } catch (error) {
      log.debug("Run attribution unavailable: " + String(error));
    }
  }
  return trackerEntries;
}

async function runEvents(deps: DashboardScope, query: RunQuery) {
  const { workflow, itemId, date, today, runId: requestedRunId } = query;
  const trackerDate = date || today;
  if (requestedRunId && itemId && isDeletedRun(deps.dir, {
    workflow,
    trackerDate,
    itemId,
    runId: requestedRunId,
  })) return [];
  const db = deps.projectionReady ? getProjectionDb(deps) : undefined;
  const trackerEntries = trackerHistory(deps, query, db);
  let allEvents: Awaited<ReturnType<typeof readSessionEventsTolerant>> = [];
  let usedSqlite = Boolean(db);
  if (db) {
    const wfInstance =
      resolveInstanceForRun(trackerEntries, requestedRunId) ??
      resolveInstanceForOperationCoordinator(trackerEntries, requestedRunId);

    const memberRunIds = trackerEntries
      .filter((t) => t.parentRunId === requestedRunId && typeof t.runId === "string" && t.runId.length > 0)
      .map((t) => t.runId as string);
    try {
      const sqliteEvents = querySessionEventsForRun(db, {
        runId: requestedRunId,
        workflow,
        itemId,
        trackerDate,
        ...(wfInstance ? { workflowInstance: wfInstance } : {}),
        ...(memberRunIds.length > 0 ? { memberRunIds } : {}),
      });
      allEvents = sqliteEvents;
    } catch (err) {
      usedSqlite = false;
      const msg = err instanceof Error ? err.message : String(err);
      log.warn(
        `run-events SQLite query failed (runId=${requestedRunId}): ${msg} — falling back to JSONL`,
      );
    }
  }
  if (!usedSqlite) {
    allEvents = await readSessionEventsTolerant(deps.dir);
  }
  const filtered = filterEventsForRun(allEvents, trackerEntries, requestedRunId);
  return filtered;
}

export function projectionQueries(deps: DashboardScope) {
  const db = getProjectionDb(deps);
  if (!db) return;
  return {
    today: dateLocal,
    health: () => queryProjectionHealth(db, deps.dir),
    entries: queryEntriesPayload.bind(null, db),
    runs: queryRunsForItem.bind(null, db),
  };
}

export function liveQueries(deps: DashboardScope) {
  return {
    today: dateLocal,
    sessions: () => filterLiveSessionState(getCachedSessionState(deps.dir)),
    entries: entries.bind(null, deps),
    logs: logs.bind(null, deps),
    runEvents: runEvents.bind(null, deps),
    runEventKey,
    entriesChanged: () => projectionChanged(() => getProjectionDb(deps), () => getCachedEntriesPayload.reset()),
    runChanged: (runId: string) => projectionChanged(() => deps.projectionReady && runId ? getProjectionDb(deps) : undefined),
  };
}

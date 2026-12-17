import type { Database, Statement } from "@hr-automation/platform/sqlite";
import type { SessionEvent } from "../../session-events.js";
import { readStmts } from "./statements.js";
import { isRunTombstonedInDb } from "../../deletions/visible.js";

const coordinatorStmtCache = new WeakMap<Database, Map<string, Statement>>();

function getCoordinatorStmt(
  db: Database,
  instanceClause: string,
  placeholders: string,
): Statement {
  let byShape = coordinatorStmtCache.get(db);
  if (!byShape) {
    byShape = new Map();
    coordinatorStmtCache.set(db, byShape);
  }
  const key = `${instanceClause}\0${placeholders}`;
  let stmt = byShape.get(key);
  if (!stmt) {
    stmt = db.prepare(
      `SELECT raw_json FROM session_events
       WHERE run_id = @runId ${instanceClause} OR run_id IN (${placeholders})
       ORDER BY ts_ms ASC, id ASC`,
    );
    byShape.set(key, stmt);
  }
  return stmt;
}

export function querySessionEventsForRun(
  db: Database,
  opts: {
    runId: string;
    workflowInstance?: string;
    memberRunIds?: readonly string[];
    workflow?: string;
    itemId?: string;
    trackerDate?: string;
  },
): SessionEvent[] {
  if (opts.workflow && opts.itemId && isRunTombstonedInDb(db, {
    workflow: opts.workflow,
    itemId: opts.itemId,
    runId: opts.runId,
    ...(opts.trackerDate ? { trackerDate: opts.trackerDate } : {}),
  })) return [];
  const s = readStmts(db);
  const members = (opts.memberRunIds ?? []).filter((r) => r && r !== opts.runId);
  let rows: Array<{ raw_json: string }>;
  if (members.length > 0) {

    const placeholders = members.map((_, i) => `@m${i}`).join(", ");
    const instanceClause = opts.workflowInstance
      ? "OR (run_id IS NULL AND workflow_instance = @instance)"
      : "";
    const stmt = getCoordinatorStmt(db, instanceClause, placeholders);
    const bindings: Record<string, string> = { runId: opts.runId };
    if (opts.workflowInstance) bindings.instance = opts.workflowInstance;
    members.forEach((r, i) => { bindings[`m${i}`] = r; });
    rows = stmt.all(bindings) as Array<{ raw_json: string }>;
  } else if (opts.workflowInstance) {
    rows = s.selectSessionEventsByRunIdAndInstance.all({ runId: opts.runId, instance: opts.workflowInstance }) as Array<{ raw_json: string }>;
  } else {
    rows = s.selectSessionEventsByRunId.all({ runId: opts.runId }) as Array<{ raw_json: string }>;
  }
  const out: SessionEvent[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.raw_json) as SessionEvent);
    } catch {
      continue;
    }
  }
  return out;
}

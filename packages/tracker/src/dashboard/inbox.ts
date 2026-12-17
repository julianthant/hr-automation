import { z } from "zod";
import { openDatabase, transaction } from "@hr-automation/platform/sqlite";
import { notificationDbFile } from "../paths.js";

const text = z.string().max(512);
const entry = z.strictObject({
  id: text.min(1), kind: text.min(1), title: z.string().max(2048),
  description: z.string().max(8192).optional(), source: text.optional(), subject: text.optional(),
  severity: z.enum(["info","success","message","warning","error"]),
  traceId: text.optional(), dedupeKey: z.string().min(1).max(2048).optional(),
  ts: z.number().int().nonnegative(), rerunnable: z.boolean().optional(),
  entityRef: z.strictObject({ workflow: text.min(1), id: text.min(1), runId: text.optional(), date: text.optional() }).optional(),
});
export const mutation = z.strictObject({
  action: z.enum(["record","read","unread","dismiss"]),
  items: z.array(entry).min(1).max(100),
});

export function inbox(dir: string, edit?: z.infer<typeof mutation>) {
  const db = openDatabase(notificationDbFile(dir));
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS inbox (
      key TEXT PRIMARY KEY, ts INTEGER NOT NULL, payload TEXT, state TEXT NOT NULL
    )`);
    if (!edit) {
      const rows = db.prepare("SELECT key,payload,state FROM inbox ORDER BY ts DESC").all() as
        Array<{key: string; payload: string | null; state: string}>;
      return rows.map(({key,payload,state}) => ({ key, state, item: payload ? entry.parse(JSON.parse(payload)) : null }));
    }
    transaction(db, () => {
      const save = db.prepare(`INSERT INTO inbox VALUES(?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
        ts = max(inbox.ts,excluded.ts),
        payload = CASE WHEN excluded.state = 'dismiss' THEN NULL
          WHEN excluded.ts >= inbox.ts THEN excluded.payload ELSE inbox.payload END,
        state = CASE WHEN excluded.state = 'record' THEN inbox.state ELSE excluded.state END
        WHERE inbox.state != 'dismiss'`);
      for (const item of edit.items) {
        save.run(item.dedupeKey ?? item.id, item.ts, edit.action === "dismiss" ? null : JSON.stringify(item), edit.action);
      }

      db.exec("DELETE FROM inbox WHERE key IN (SELECT key FROM inbox ORDER BY ts DESC LIMIT -1 OFFSET 300)");
    });
    return [];
  } finally {
    db.close();
  }
}

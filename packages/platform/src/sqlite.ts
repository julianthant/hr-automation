import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface Statement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  iterate(...params: unknown[]): IterableIterator<unknown>;
}

export interface Database {
  prepare(sql: string): Statement;
  exec(sql: string): void;
  close(): void;
}

export function readOfflineSnapshot<T>(bytes: Buffer, inspect: (database: Database) => T): T {
  const image = Buffer.from(bytes);
  if (image.length < 100 || image[18] !== image[19] || ![1, 2].includes(image[18])) {
    throw new Error("Invalid SQLite image");
  }
  image[18] = image[19] = 1;
  const db = new DatabaseSync(":memory:");
  try {
    (db as DatabaseSync & { deserialize(data: Uint8Array): void }).deserialize(image);
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON");
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' OR sql LIKE 'CREATE VIRTUAL%'").get() ||
        db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
        db.prepare("PRAGMA foreign_key_check").get()) {
      throw new Error("Invalid SQLite snapshot");
    }
    return inspect(wrapDatabase(db));
  } finally {
    db.close();
  }
}

export interface OpenDatabaseOpts {

  readonly?: boolean;

  fileMustExist?: boolean;

  applyDefaultPragmas?: boolean;
}

export function openDatabase(path: string, opts: OpenDatabaseOpts = {}): Database {
  const fileMustExist = opts.fileMustExist === true;
  const applyDefaults = opts.applyDefaultPragmas !== false;

  if (fileMustExist && !existsSync(path)) {
    throw new Error(`SQLite database not found: ${path}`);
  }

  if (!fileMustExist && path !== ":memory:") {
    const dir = dirname(path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(path, {
    readOnly: opts.readonly === true,
  });

  if (applyDefaults && opts.readonly !== true) {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA foreign_keys = ON");
  }

  return wrapDatabase(db);
}

function wrapDatabase(raw: DatabaseSync): Database {

  return {
    prepare(sql: string): Statement {
      const stmt = raw.prepare(sql);
      stmt.setAllowUnknownNamedParameters(true);
      return stmt as unknown as Statement;
    },
    exec(sql: string): void {
      raw.exec(sql);
    },
    close(): void {
      raw.close();
    },
  };
}

const txDepthByDb = new WeakMap<Database, number>();

export function transaction<T>(db: Database, body: () => T): T {
  const depth = txDepthByDb.get(db) ?? 0;
  if (depth === 0) {

    db.exec("BEGIN IMMEDIATE");
    txDepthByDb.set(db, 1);
    try {
      const result = body();
      db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        throw err;
      }
      throw err;
    } finally {
      txDepthByDb.set(db, 0);
    }
  }
  const sp = `_compat_${depth}`;

  db.exec(`SAVEPOINT ${sp}`);
  txDepthByDb.set(db, depth + 1);
  try {
    const result = body();
    db.exec(`RELEASE ${sp}`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO ${sp}`);
      db.exec(`RELEASE ${sp}`);
    } catch {
      throw err;
    }
    throw err;
  } finally {
    txDepthByDb.set(db, depth);
  }
}

export { DatabaseSync };

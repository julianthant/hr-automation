import { statSync } from "node:fs";
import { resolve } from "node:path";

import { openDatabase, transaction, type Database } from "@hr-automation/platform/sqlite";

import { DEFAULT_DIR } from "../jsonl-core.js";
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from "./schema.js";

interface OpenDbEntry {
  db: Database;
  fingerprint: DbFingerprint | null;
}

const openDbs = new Map<string, OpenDbEntry>();

interface DbFingerprint {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
}
interface ReadyCacheEntry {
  path: string;
  fingerprint: DbFingerprint;
}
let readyCache: ReadyCacheEntry | null = null;

export function stateDbPath(dir: string = DEFAULT_DIR): string {
  return resolve(dir, "state.db");
}

function fingerprintOf(path: string): DbFingerprint | null {
  try {
    const stat = statSync(path);
    return { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

function fingerprintsMatch(a: DbFingerprint, b: DbFingerprint): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

function sameFileIdentity(a: DbFingerprint, b: DbFingerprint): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function closeReplacedDatabase(db: Database) {
  try {
    db.close();
  } catch {
    return;
  }
}

export function openStateDb(dir: string = DEFAULT_DIR): Database {
  const path = stateDbPath(dir);
  const existing = openDbs.get(path);
  const currentFingerprint = fingerprintOf(path);
  if (existing) {
    if (existing.fingerprint && currentFingerprint && sameFileIdentity(existing.fingerprint, currentFingerprint)) {
      return existing.db;
    }
    closeReplacedDatabase(existing.db);
    openDbs.delete(path);
    if (readyCache?.path === path) readyCache = null;
  }

  const db = openDatabase(path);
  try {
    runMigrations(db);
  } catch (error) {
    db.close();
    throw error;
  }
  const fingerprint = fingerprintOf(path);
  readyCache = fingerprint ? { path, fingerprint } : null;
  openDbs.set(path, { db, fingerprint });
  return db;
}

export function isStateDbReady(dir: string = DEFAULT_DIR): boolean {
  const path = stateDbPath(dir);
  const fingerprint = fingerprintOf(path);

  if (!fingerprint) {
    if (readyCache?.path === path) readyCache = null;
    return false;
  }

  if (readyCache?.path === path && fingerprintsMatch(readyCache.fingerprint, fingerprint)) {
    return true;
  }

  let db: Database | null = null;
  try {
    db = openDatabase(path, { readonly: true, fileMustExist: true, applyDefaultPragmas: false });
    const row = db.prepare("SELECT version FROM schema_version WHERE id = 1").get() as { version?: number } | undefined;
    const ready = row?.version === LATEST_SCHEMA_VERSION;
    if (ready) {

      const confirmed = fingerprintOf(path);
      readyCache = confirmed ? { path, fingerprint: confirmed } : null;
    } else if (readyCache?.path === path) {
      readyCache = null;
    }
    return ready;
  } catch {
    if (readyCache?.path === path) readyCache = null;
    return false;
  } finally {
    db?.close();
  }
}

export function runMigrations(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);
  const row = db.prepare("SELECT version FROM schema_version WHERE id = 1").get() as { version?: number } | undefined;
  let current = row?.version ?? 0;
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    transaction(db, () => {
      db.exec(migration.sql);
      db.prepare(`
        INSERT INTO schema_version (id, version, applied_at)
        VALUES (1, @version, @appliedAt)
        ON CONFLICT(id) DO UPDATE SET version = excluded.version, applied_at = excluded.applied_at
      `).run({ version: migration.version, appliedAt: new Date().toISOString() });
    });
    current = migration.version;
  }
}

export function closeStateDb(dir: string = DEFAULT_DIR): void {
  const path = stateDbPath(dir);
  const entry = openDbs.get(path);
  if (readyCache?.path === path) readyCache = null;
  if (!entry) return;
  entry.db.close();
  openDbs.delete(path);
}

export const closeStateDbForTests = closeStateDb;

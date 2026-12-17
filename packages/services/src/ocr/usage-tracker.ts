import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { openDatabase, transaction, type Database } from "@hr-automation/platform/sqlite";
import { numEnv } from "@hr-automation/platform/env";
import type { ModelLimit } from "./provider-limits.js";
import { hashKeyValue } from "./rotation.js";
import type { RateLimitInfo } from "./rate-limit-headers.js";

import { cellId, dayUtc, nextUtcMidnight, mergeCell, type Candidate, type ReservedToken,
  type ReserveOpts, type ReserveResult, type CellState, type PersistedState } from "./usage-cells.js";
export type { Candidate, ReservedToken, ReserveOpts, ReserveResult } from "./usage-cells.js";

const WINDOW_MS = 60_000;
const BACKOFF_BASE_MS = numEnv("OCR_BACKOFF_BASE_MS", 2_000, { min: 0 });
const BACKOFF_CAP_MS = numEnv("OCR_BACKOFF_CAP_MS", 60_000, { min: 0 });
const FLUSH_DEBOUNCE_MS = 250;

export class UsageTracker {
  private cells = new Map<string, CellState>();
  private readonly statePath: string;
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly quotaDb: Database;
  private closed = false;

  constructor(cacheDir: string) {
    if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true });
    this.statePath = join(cacheDir, "ocr-usage-state.json");
    this.quotaDb = openDatabase(join(cacheDir, "ocr-usage.sqlite"));
    this.quotaDb.exec(`
      CREATE TABLE IF NOT EXISTS reservations (
        reservation_id TEXT PRIMARY KEY,
        cell_id TEXT NOT NULL,
        reserved_at_ms INTEGER NOT NULL,
        epoch_day INTEGER NOT NULL,
        estimated_tokens INTEGER NOT NULL,
        actual_tokens INTEGER
      );
      CREATE INDEX IF NOT EXISTS reservations_cell_time_idx ON reservations(cell_id, reserved_at_ms);
      CREATE INDEX IF NOT EXISTS reservations_cell_day_idx ON reservations(cell_id, epoch_day);
    `);
    this.load();
  }

  private load(): void {
    const persisted = this.readPersisted();
    for (const [id, c] of Object.entries(persisted.cells)) {
      this.cells.set(id, {
        reqTimes: [],
        tokTimes: [],
        rpdCount: c.rpdCount,
        rpdEpochDay: c.rpdEpochDay,
        cooldownUntilMs: c.cooldownUntilMs,
        consecFails: 0,
        dead: c.dead,
      });
    }
  }

  private readPersisted(): PersistedState {
    if (!existsSync(this.statePath)) return { cells: {} };
    const parsed = JSON.parse(readFileSync(this.statePath, "utf-8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`OCR usage state ${this.statePath} is corrupt: expected an object`);
    }
    const cells = (parsed as { cells?: unknown }).cells;
    if (!cells || typeof cells !== "object" || Array.isArray(cells)) {
      throw new Error(`OCR usage state ${this.statePath} is corrupt: expected a cells object`);
    }
    for (const [id, value] of Object.entries(cells)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`OCR usage state ${this.statePath} is corrupt at cell ${id}`);
      }
      const cell = value as Record<string, unknown>;
      if (
        !Number.isFinite(cell.rpdCount) || !Number.isFinite(cell.rpdEpochDay) ||
        !Number.isFinite(cell.cooldownUntilMs) || typeof cell.dead !== "boolean"
      ) {
        throw new Error(`OCR usage state ${this.statePath} has invalid quota metadata at cell ${id}`);
      }
    }
    return parsed as PersistedState;
  }

  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (!this.dirty) return;
    const dir = dirname(this.statePath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const persisted = this.mergePersisted(this.readPersisted());
    this.applyPersisted(persisted);
    const tmpPath = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(persisted));
    renameSync(tmpPath, this.statePath);
    this.dirty = false;
  }

  private snapshot(): PersistedState {
    const snapshot: PersistedState = { cells: {} };
    for (const [id, c] of this.cells) {
      snapshot.cells[id] = {
        rpdCount: c.rpdCount,
        rpdEpochDay: c.rpdEpochDay,
        cooldownUntilMs: c.cooldownUntilMs,
        dead: c.dead,
      };
    }
    return snapshot;
  }

  private mergePersisted(onDisk: PersistedState): PersistedState {
    const local = this.snapshot();
    const merged: PersistedState = { cells: { ...onDisk.cells } };
    for (const [id, localCell] of Object.entries(local.cells)) {
      const diskCell = merged.cells[id];
      merged.cells[id] = diskCell ? mergeCell(diskCell, localCell) : localCell;
    }
    return merged;
  }

  private applyPersisted(persisted: PersistedState): void {
    const nowMs = Date.now();
    for (const [id, c] of Object.entries(persisted.cells ?? {})) {
      const cell = this.cells.get(id) ?? {
        reqTimes: [],
        tokTimes: [],
        rpdCount: 0,
        rpdEpochDay: dayUtc(nowMs),
        cooldownUntilMs: 0,
        consecFails: 0,
        dead: false,
      };
      cell.rpdCount = c.rpdCount ?? 0;
      cell.rpdEpochDay = c.rpdEpochDay ?? 0;
      cell.cooldownUntilMs = c.cooldownUntilMs ?? 0;
      cell.dead = c.dead ?? false;
      this.cells.set(id, cell);
    }
  }

  private markDirty(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      try {
        if (this.dirty) this.flush();
      } catch { return }
    }, FLUSH_DEBOUNCE_MS);
    this.flushTimer.unref?.();
  }

  private cell(id: string, nowMs: number): CellState {
    let c = this.cells.get(id);
    if (!c) {
      c = {
        reqTimes: [],
        tokTimes: [],
        rpdCount: 0,
        rpdEpochDay: dayUtc(nowMs),
        cooldownUntilMs: 0,
        consecFails: 0,
        dead: false,
      };
      this.cells.set(id, c);
    }
    const today = dayUtc(nowMs);
    if (c.rpdEpochDay !== today) {
      c.rpdCount = 0;
      c.rpdEpochDay = today;
      if (c.cooldownUntilMs > nowMs && c.cooldownUntilMs - nowMs > WINDOW_MS) c.cooldownUntilMs = 0;
      this.markDirty();
    }
    const cutoff = nowMs - WINDOW_MS;
    if (c.reqTimes.length) c.reqTimes = c.reqTimes.filter((t) => t > cutoff);
    if (c.tokTimes.length) c.tokTimes = c.tokTimes.filter((e) => e.t > cutoff);
    return c;
  }

  private tpmUsed(c: CellState): number {
    let sum = 0;
    for (const e of c.tokTimes) sum += e.tok;
    return sum;
  }

  private sharedUsage(id: string, nowMs: number): {
    minute: Array<{ reserved_at_ms: number; tokens: number }>;
    rpdCount: number;
  } {
    const minute = this.quotaDb.prepare(`
      SELECT reserved_at_ms, COALESCE(actual_tokens, estimated_tokens) AS tokens
      FROM reservations WHERE cell_id = @id AND reserved_at_ms > @cutoff
      ORDER BY reserved_at_ms ASC
    `).all({ id, cutoff: nowMs - WINDOW_MS }) as Array<{ reserved_at_ms: number; tokens: number }>;
    const daily = this.quotaDb.prepare(`
      SELECT COUNT(*) AS count FROM reservations WHERE cell_id = @id AND epoch_day = @day
    `).get({ id, day: dayUtc(nowMs) }) as { count: number };
    return { minute, rpdCount: daily.count };
  }

  private msUntilFree(
    c: CellState,
    limit: ModelLimit,
    estTokens: number,
    nowMs: number,
    shared: { minute: Array<{ reserved_at_ms: number; tokens: number }>; rpdCount: number },
  ): number {
    if (c.dead) return Number.POSITIVE_INFINITY;
    let wait = Math.max(0, c.cooldownUntilMs - nowMs);
    if (limit.rpd > 0 && Math.max(c.rpdCount, shared.rpdCount) >= limit.rpd) {
      wait = Math.max(wait, nextUtcMidnight(nowMs) - nowMs);
    }
    if (shared.minute.length >= limit.rpm) {
      const oldest = shared.minute[shared.minute.length - limit.rpm].reserved_at_ms;
      wait = Math.max(wait, oldest + WINDOW_MS - nowMs);
    }
    const sharedTokens = shared.minute.reduce((sum, row) => sum + row.tokens, 0);
    if (sharedTokens + estTokens > limit.tpm && shared.minute.length) {
      wait = Math.max(wait, shared.minute[0].reserved_at_ms + WINDOW_MS - nowMs);
    }
    return wait;
  }

  reserve(candidates: Candidate[], nowMs = Date.now(), opts: ReserveOpts = {}): ReserveResult {
    return transaction(this.quotaDb, () => this.reserveLocked(candidates, nowMs, opts));
  }

  private reserveLocked(candidates: Candidate[], nowMs: number, opts: ReserveOpts): ReserveResult {
    this.quotaDb.prepare("DELETE FROM reservations WHERE epoch_day < @day").run({ day: dayUtc(nowMs) });
    if (candidates.length === 0) return { kind: "exhausted" };
    let best: { idx: number; cell: CellState; c: Candidate; id: string; sharedRpdCount: number } | null = null;
    let minWait = Number.POSITIVE_INFINITY;
    let minWaitTier1 = Number.POSITIVE_INFINITY;
    let anyAlive = false;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const id = cellId(cand.provider, hashKeyValue(cand.keyValue), cand.model);
      const cell = this.cell(id, nowMs);
      const shared = this.sharedUsage(id, nowMs);
      if (!cell.dead) anyAlive = true;
      const wait = this.msUntilFree(cell, cand.limit, cand.limit.imgTokens, nowMs, shared);
      if (wait === 0) {
        const tier = cand.tier ?? 1;
        const bestTier = best ? (best.c.tier ?? 1) : Number.POSITIVE_INFINITY;
        const rpdCount = Math.max(cell.rpdCount, shared.rpdCount);
        if (!best || tier < bestTier || (tier === bestTier && rpdCount < best.sharedRpdCount)) {
          best = { idx: i, cell, c: cand, id, sharedRpdCount: rpdCount };
        }
      } else if (Number.isFinite(wait)) {
        minWait = Math.min(minWait, wait);
        if ((cand.tier ?? 1) === 1) minWaitTier1 = Math.min(minWaitTier1, wait);
      }
    }

    const { preferTier1WaitMs: patience = 0 } = opts;
    if (best && (best.c.tier ?? 1) >= 2 && patience > 0 && minWaitTier1 <= patience) {
      return { kind: "wait", waitMs: minWaitTier1 };
    }

    if (best) {
      const estTokens = best.c.limit.imgTokens;
      const reservationId = randomUUID();
      this.quotaDb.prepare(`
        INSERT INTO reservations (
          reservation_id, cell_id, reserved_at_ms, epoch_day, estimated_tokens, actual_tokens
        ) VALUES (@reservationId, @cellId, @nowMs, @epochDay, @estTokens, NULL)
      `).run({ reservationId, cellId: best.id, nowMs, epochDay: dayUtc(nowMs), estTokens });
      best.cell.reqTimes.push(nowMs);
      best.cell.tokTimes.push({ t: nowMs, tok: estTokens });
      best.cell.rpdCount += 1;
      this.markDirty();
      return {
        kind: "ok",
        token: {
          reservationId,
          provider: best.c.provider,
          keyHash: hashKeyValue(best.c.keyValue),
          keyIndex: best.c.keyIndex,
          model: best.c.model,
          estTokens,
        },
      };
    }
    if (!anyAlive) return { kind: "exhausted" };
    return { kind: "wait", waitMs: Number.isFinite(minWait) ? minWait : WINDOW_MS };
  }

  commit(token: ReservedToken, actualTokens: number | undefined, nowMs = Date.now()): void {
    if (token.reservationId && actualTokens != null) {
      this.quotaDb.prepare(`
        UPDATE reservations SET actual_tokens = @actualTokens WHERE reservation_id = @reservationId
      `).run({ actualTokens, reservationId: token.reservationId });
    }
    const c = this.cells.get(cellId(token.provider, token.keyHash, token.model));
    if (!c) return;
    c.consecFails = 0;
    if (actualTokens != null && c.tokTimes.length) {
      c.tokTimes[c.tokTimes.length - 1] = { t: nowMs, tok: actualTokens };
    }
  }

  penalize(token: ReservedToken, info: RateLimitInfo, nowMs = Date.now()): void {
    const c = this.cells.get(cellId(token.provider, token.keyHash, token.model));
    if (!c) return;
    c.consecFails += 1;
    switch (info.kind) {
      case "auth":
        c.dead = true;
        this.markDirty();
        return;
      case "quota-exhausted":
        c.cooldownUntilMs = nowMs + (info.retryAfterMs ?? nextUtcMidnight(nowMs) - nowMs);
        c.rpdCount = Math.max(c.rpdCount, Number.MAX_SAFE_INTEGER / 2);
        this.markDirty();
        return;
      case "rate-limit":
        c.cooldownUntilMs = nowMs + (info.retryAfterMs ?? this.backoff(c.consecFails));
        this.markDirty();
        return;
      case "transient":
        c.cooldownUntilMs = nowMs + (info.retryAfterMs ?? this.backoff(c.consecFails, 1_000));
        this.markDirty();
        return;
      case "permanent":
        return;
    }
  }

  private backoff(fails: number, base = BACKOFF_BASE_MS): number {
    const exp = Math.min(base * 2 ** (fails - 1), BACKOFF_CAP_MS);
    return exp + Math.floor(Math.random() * Math.min(exp, 1_000));
  }

  inspect(nowMs = Date.now()): Array<{
    cell: string;
    rpdCount: number;
    rpmNow: number;
    tpmNow: number;
    cooldownMs: number;
    dead: boolean;
  }> {
    const out = [];
    for (const [id, c] of this.cells) {
      this.cell(id, nowMs);
      out.push({
        cell: id,
        rpdCount: c.rpdCount,
        rpmNow: c.reqTimes.length,
        tpmNow: this.tpmUsed(c),
        cooldownMs: Math.max(0, c.cooldownUntilMs - nowMs),
        dead: c.dead,
      });
    }
    return out;
  }

  close(): void {
    if (this.closed) return;
    this.flush();
    this.quotaDb.close();
    this.closed = true;
  }
}

const trackerCache = new Map<string, UsageTracker>();

export function getUsageTracker(cacheDir: string): UsageTracker {
  let t = trackerCache.get(cacheDir);
  if (!t) {
    t = new UsageTracker(cacheDir);
    trackerCache.set(cacheDir, t);
  }
  return t;
}

export function __resetUsageTrackerForTests(): void {
  for (const tracker of trackerCache.values()) tracker.close();
  trackerCache.clear();
}

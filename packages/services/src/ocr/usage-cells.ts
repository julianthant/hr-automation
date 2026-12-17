import type { ModelLimit, VisionProviderId } from "./provider-limits.js";

export interface Candidate {
  provider: VisionProviderId;
  keyValue: string;
  keyIndex: number;
  model: string;
  limit: ModelLimit;
  priority: number;
  tier?: number;
}

export interface ReservedToken {
  reservationId?: string;
  provider: VisionProviderId;
  keyHash: string;
  keyIndex: number;
  model: string;
  estTokens: number;
}

export type ReserveResult =
  | { kind: "ok"; token: ReservedToken }
  | { kind: "wait"; waitMs: number }
  | { kind: "exhausted" };

export interface ReserveOpts {
  preferTier1WaitMs?: number;
}

export interface CellState {
  reqTimes: number[];
  tokTimes: Array<{ t: number; tok: number }>;
  rpdCount: number;
  rpdEpochDay: number;
  cooldownUntilMs: number;
  consecFails: number;
  dead: boolean;
}

export interface PersistedCell {
  rpdCount: number;
  rpdEpochDay: number;
  cooldownUntilMs: number;
  dead: boolean;
}
export interface PersistedState {
  cells: Record<string, PersistedCell>;
}

export function dayUtc(ms: number): number {
  return Math.floor(ms / (24 * 3_600_000));
}
export function nextUtcMidnight(nowMs: number): number {
  return (dayUtc(nowMs) + 1) * 24 * 3_600_000;
}
export function cellId(provider: string, keyHash: string, model: string): string {
  return `${provider}::${keyHash}::${model}`;
}

export function mergeCell(a: PersistedCell, b: PersistedCell): PersistedCell {
  const newerDay = Math.max(a.rpdEpochDay ?? 0, b.rpdEpochDay ?? 0);
  const sameDay = (a.rpdEpochDay ?? 0) === (b.rpdEpochDay ?? 0);
  return {
    rpdEpochDay: newerDay,
    rpdCount: sameDay
      ? Math.max(a.rpdCount ?? 0, b.rpdCount ?? 0)
      : (a.rpdEpochDay ?? 0) > (b.rpdEpochDay ?? 0)
        ? a.rpdCount ?? 0
        : b.rpdCount ?? 0,
    cooldownUntilMs: Math.max(a.cooldownUntilMs ?? 0, b.cooldownUntilMs ?? 0),
    dead: Boolean(a.dead || b.dead),
  };
}

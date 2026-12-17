import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { log } from "@hr-automation/tracker/log";

export const DUO_WEBAUTHN_CREDENTIAL_PATH = ".auth/duo-webauthn.json";
export const DUO_WEBAUTHN_LOCK_DIR = ".auth/duo-webauthn.lock";
export const DUO_WEBAUTHN_SIGNCOUNT_RESERVE = 10;

const DUO_WEBAUTHN_ENV_FLAG = "HR_AUTOMATION_DUO_WEBAUTHN";
const DUO_WEBAUTHN_CREDENTIAL_PATH_ENV = "HR_AUTOMATION_DUO_WEBAUTHN_CREDENTIAL_PATH";
const DUO_WEBAUTHN_LOCK_DIR_ENV = "HR_AUTOMATION_DUO_WEBAUTHN_LOCK_DIR";
const DUO_WEBAUTHN_LOCK_STALE_MS_ENV = "HR_AUTOMATION_DUO_WEBAUTHN_LOCK_STALE_MS";
const DUO_WEBAUTHN_LOCK_STALE_MS = 10 * 60_000;
const DUO_WEBAUTHN_LOCK_POLL_MS = 250;

export type DuoWebAuthnTransport = "internal" | "usb";

export interface DuoWebAuthnCredential {
  rpId: string;
  credentialId: string;
  privateKey: string;
  userHandle?: string;
  signCount: number;
  isResidentCredential: boolean;
  transport: DuoWebAuthnTransport;
  enrolledAt?: string;
}

export function isDuoWebAuthnEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.HR_AUTOMATION_DUO_EXTENSION === "1") return false;
  return env[DUO_WEBAUTHN_ENV_FLAG] === "1";
}

export function duoWebAuthnCredentialPath(env: NodeJS.ProcessEnv = process.env): string {
  return env[DUO_WEBAUTHN_CREDENTIAL_PATH_ENV]?.trim() || DUO_WEBAUTHN_CREDENTIAL_PATH;
}

function duoWebAuthnLockDir(env: NodeJS.ProcessEnv = process.env): string {
  return env[DUO_WEBAUTHN_LOCK_DIR_ENV]?.trim() || DUO_WEBAUTHN_LOCK_DIR;
}

export function parseDuoWebAuthnCredential(raw: unknown): DuoWebAuthnCredential | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
  if (!str(r.rpId) || !str(r.credentialId) || !str(r.privateKey)) return undefined;
  if (typeof r.signCount !== "number" || !Number.isFinite(r.signCount)) return undefined;
  const transport = r.transport === "usb" ? "usb" : r.transport === "internal" ? "internal" : undefined;
  if (!transport) return undefined;
  return {
    rpId: r.rpId,
    credentialId: r.credentialId,
    privateKey: r.privateKey,
    ...(str(r.userHandle) ? { userHandle: r.userHandle } : {}),
    signCount: r.signCount,
    isResidentCredential: r.isResidentCredential === true,
    transport,
    ...(str(r.enrolledAt) ? { enrolledAt: r.enrolledAt } : {}),
  };
}

export function parseDuoWebAuthnCredentials(raw: unknown): DuoWebAuthnCredential[] {
  const entries = duoCredentialEntries(raw);
  if (entries) {
    return entries
      .map((c) => parseDuoWebAuthnCredential(c))
      .filter((c): c is DuoWebAuthnCredential => c !== undefined);
  }
  const single = parseDuoWebAuthnCredential(raw);
  return single ? [single] : [];
}

function duoCredentialEntries(raw: unknown): unknown[] | undefined {
  if (Array.isArray(raw)) return raw as unknown[];
  if (raw && typeof raw === "object" && Array.isArray((raw as { credentials?: unknown }).credentials)) {
    return (raw as { credentials: unknown[] }).credentials;
  }
  return undefined;
}

export function factorPatternForTransport(transport: DuoWebAuthnTransport): RegExp {
  return transport === "usb" ? /security key/i : /touch id/i;
}

export function mergeDuoWebAuthnCredential(
  existing: DuoWebAuthnCredential[],
  next: DuoWebAuthnCredential,
): DuoWebAuthnCredential[] {
  return [
    ...existing.filter((c) => c.transport !== next.transport && c.credentialId !== next.credentialId),
    next,
  ];
}

export const DUO_WEBAUTHN_SIGNCOUNT_JUMP_LIMIT = 1_000;

export function nextSignCount(saved: number, observed: number | undefined): number {
  const base = Math.max(saved, 0);
  if (observed === undefined || !Number.isFinite(observed)) return base;
  const obs = Math.trunc(observed);
  if (obs > base + DUO_WEBAUTHN_SIGNCOUNT_JUMP_LIMIT) return base;
  return Math.max(base, obs);
}

export interface DuoWebAuthnLock {
  release(): void;
}

interface DuoWebAuthnLockOwner {
  pid: number;
  token: string;
  acquiredAt: string;
  updatedAt: string;
}

export function numericEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function duoWebAuthnAbortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  if (typeof reason === "string" && reason) return new Error(reason);
  return new Error("Duo WebAuthn lock wait aborted");
}

async function waitForDuoWebAuthnLock(ms: number, abortSignal?: AbortSignal): Promise<void> {
  try {
    await sleep(ms, undefined, { signal: abortSignal });
  } catch (err) {
    if (abortSignal?.aborted) throw duoWebAuthnAbortReason(abortSignal);
    throw err;
  }
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLockOwner(ownerPath: string): DuoWebAuthnLockOwner | undefined {
  try {
    const raw = JSON.parse(readFileSync(ownerPath, "utf8")) as Partial<DuoWebAuthnLockOwner>;
    if (
      typeof raw.pid === "number" &&
      typeof raw.token === "string" &&
      typeof raw.acquiredAt === "string" &&
      typeof raw.updatedAt === "string"
    ) {
      return raw as DuoWebAuthnLockOwner;
    }
  } catch { return }
  return undefined;
}

function lockMtimeMs(lockDir: string, ownerPath: string): number {
  try {
    return statSync(ownerPath).mtimeMs;
  } catch {
    return statSync(lockDir).mtimeMs;
  }
}

function isDuoWebAuthnLockStale(lockDir: string, ownerPath: string, staleMs: number): boolean {
  const owner = readLockOwner(ownerPath);
  if (owner && !isProcessAlive(owner.pid)) return true;
  try {
    return Date.now() - lockMtimeMs(lockDir, ownerPath) > staleMs;
  } catch {
    return true;
  }
}

function writeLockOwner(ownerPath: string, owner: DuoWebAuthnLockOwner): void {
  writeFileSync(ownerPath, `${JSON.stringify(owner)}\n`, { encoding: "utf8", mode: 0o600 });
}

export async function acquireDuoWebAuthnLock(
  opts: {
    abortSignal?: AbortSignal;
    lockDir?: string;
    staleMs?: number;
    pollMs?: number;
  } = {},
): Promise<DuoWebAuthnLock> {
  const lockDir = opts.lockDir ?? duoWebAuthnLockDir();
  const ownerPath = join(lockDir, "owner.json");
  const staleMs = opts.staleMs ?? numericEnv(DUO_WEBAUTHN_LOCK_STALE_MS_ENV, DUO_WEBAUTHN_LOCK_STALE_MS);
  const pollMs = opts.pollMs ?? DUO_WEBAUTHN_LOCK_POLL_MS;

  mkdirSync(dirname(lockDir), { recursive: true, mode: 0o700 });
  while (true) {
    opts.abortSignal?.throwIfAborted();
    try {
      mkdirSync(lockDir, { mode: 0o700 });
      break;
    } catch (err) {
      if (!(err && typeof err === "object" && "code" in err && err.code === "EEXIST")) throw err;
      if (isDuoWebAuthnLockStale(lockDir, ownerPath, staleMs)) {
        rmSync(lockDir, { recursive: true, force: true });
        continue;
      }
      await waitForDuoWebAuthnLock(pollMs, opts.abortSignal);
    }
  }

  return maintainLock(lockDir, ownerPath, staleMs);
}

function maintainLock(lockDir: string, ownerPath: string, staleMs: number): DuoWebAuthnLock {
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const owner: DuoWebAuthnLockOwner = {
    pid: process.pid,
    token,
    acquiredAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  try {
    writeLockOwner(ownerPath, owner);
  } catch (err) {
    rmSync(lockDir, { recursive: true, force: true });
    throw err;
  }

  let released = false;
  const stillOwner = (): boolean => readLockOwner(ownerPath)?.token === token;
  const heartbeat = setInterval(() => {
    try {
      if (!stillOwner()) return;
      writeLockOwner(ownerPath, { ...owner, updatedAt: new Date().toISOString() });
    } catch { return }
  }, Math.min(5_000, Math.max(1_000, staleMs / 4)));
  heartbeat.unref?.();

  return {
    release: () => {
      if (released) return;
      released = true;
      clearInterval(heartbeat);
      if (stillOwner()) rmSync(lockDir, { recursive: true, force: true });
    },
  };
}

export function reserveDuoWebAuthnSignCounts(
  credentials: DuoWebAuthnCredential[],
  path: string = duoWebAuthnCredentialPath(),
  reserveBy: number = DUO_WEBAUTHN_SIGNCOUNT_RESERVE,
): boolean {
  if (credentials.length === 0) return true;
  const targetIds = new Set(credentials.map((c) => c.credentialId));
  const reserve = Math.max(1, Math.trunc(reserveBy));

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return false;
  }

  const reserveOne = (entry: unknown): boolean => {
    if (!entry || typeof entry !== "object") return false;
    const c = entry as { credentialId?: unknown; signCount?: unknown };
    if (typeof c.credentialId !== "string" || !targetIds.has(c.credentialId)) return false;
    const current = typeof c.signCount === "number" && Number.isFinite(c.signCount) ? c.signCount : 0;
    c.signCount = Math.max(current, 0) + reserve;
    return true;
  };

  let changed = false;
  const entries = duoCredentialEntries(raw);
  if (entries) {
    for (const entry of entries) changed = reserveOne(entry) || changed;
  } else {
    changed = reserveOne(raw);
  }
  if (!changed) return false;

  try {
    writeFileSync(path, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

export const DUO_WEBAUTHN_SIGNCOUNT_RESYNC = 100;

export function resyncDuoWebAuthnSignCounts(
  path: string = duoWebAuthnCredentialPath(),
  margin: number = DUO_WEBAUTHN_SIGNCOUNT_RESYNC,
): boolean {
  const creds = loadDuoWebAuthnCredentials(path);
  if (creds.length === 0) return false;
  return reserveDuoWebAuthnSignCounts(creds, path, margin);
}

export function loadDuoWebAuthnCredential(
  path: string = duoWebAuthnCredentialPath(),
): DuoWebAuthnCredential | undefined {
  return loadDuoWebAuthnCredentials(path)[0];
}

export function loadDuoWebAuthnCredentials(
  path: string = duoWebAuthnCredentialPath(),
): DuoWebAuthnCredential[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    log.warn(
      `Duo WebAuthn enabled but no credential at ${path} — run \`npm run duo:webauthn:enroll\` or unset ${DUO_WEBAUTHN_ENV_FLAG}. Falling back to manual Duo.`,
    );
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    log.warn(`Duo WebAuthn credential at ${path} is not valid JSON — falling back to manual Duo.`);
    return [];
  }
  const creds = parseDuoWebAuthnCredentials(parsed);
  if (creds.length === 0) {
    log.warn(`Duo WebAuthn credential at ${path} is missing required fields — falling back to manual Duo.`);
  }
  return creds;
}

export function persistSignCounts(observed: Map<string, number>, path: string): void {
  if (observed.size === 0) return;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return;
  }

  const bump = (entry: unknown): boolean => {
    if (!entry || typeof entry !== "object") return false;
    const c = entry as { credentialId?: unknown; signCount?: unknown };
    if (typeof c.credentialId !== "string") return false;
    const obs = observed.get(c.credentialId);
    if (obs === undefined) return false;
    const current = typeof c.signCount === "number" ? c.signCount : 0;
    const next = nextSignCount(current, obs);
    if (next === current) return false;
    c.signCount = next;
    return true;
  };

  let changed = false;
  const entries = duoCredentialEntries(raw);
  if (entries) {
    for (const entry of entries) changed = bump(entry) || changed;
  } else {
    changed = bump(raw);
  }
  if (!changed) return;

  try {
    writeFileSync(path, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
  } catch (err) {
    log.warn(`Could not persist Duo WebAuthn signCount to ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

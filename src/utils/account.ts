import { resolve } from "node:path";
import { createRequire } from "node:module";
import { z } from "zod";

// One credential per Windows user. Credentials never go in config/settings.json.
export const accountInput = z.object({
  username: z.string().trim().max(160),
  password: z.string().max(800),
  autofill: z.boolean(),
}).strict();
type Account = z.infer<typeof accountInput>;
export interface AccountVault {
  getPassword(): string | null;
  setPassword(value: string): void;
  deletePassword(): boolean;
}

export function windowsVault(): AccountVault {
  if (process.platform !== "win32") throw new Error("Requires Windows Credential Manager");
  const { Entry } = createRequire(import.meta.url)("@napi-rs/keyring") as typeof import("@napi-rs/keyring");
  return new Entry("HR Automation", "UCPath");
}

export function readAccount(vault: AccountVault): Account | null {
  const raw = vault.getPassword();
  if (raw === null) return null;
  try {
    return accountInput.parse(JSON.parse(raw));
  } catch {
    throw new Error("The UCPath account record needs to be replaced.");
  }
}

export function accountStatus(account: Account | null, env: NodeJS.ProcessEnv) {
  const saved = Boolean(account?.password);
  const fallback = Boolean(env.UCPATH_USER_ID && env.UCPATH_PASSWORD);
  return {
    username: saved ? account?.username : "",
    configured: saved || fallback,
    source: saved ? "windows" : fallback ? "environment" : "none",
    autofill: account?.autofill ?? true,
  };
}

export function saveAccount(vault: AccountVault, input: Account) {
  const existing = readAccount(vault);
  const password = input.password || (existing?.username === input.username ? existing.password : "");
  if (Boolean(password) !== Boolean(input.username) || (!input.username && existing?.username)) {
    throw new Error("Enter both username and password to change accounts.");
  }
  const value = JSON.stringify({ ...input, password });
  if (Buffer.byteLength(value, "utf16le") > 2500) throw new Error("Account record is too long.");
  vault.setPassword(value);
}

export function currentAccount() {
  return process.platform === "win32" && !process.env.VITEST && !process.env.HRAUTO_E2E_STUBS &&
    (!process.env.HRAUTO_TRACKER_DIR || resolve(process.env.HRAUTO_TRACKER_DIR) === resolve(".tracker"))
    ? readAccount(windowsVault()) : null;
}

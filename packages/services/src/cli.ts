import { currentAccount } from "@hr-automation/platform/account";
import { validateEnv } from "@hr-automation/platform/credentials";
import { log } from "@hr-automation/tracker/log";

export function requireEnv(): void {
  try {
    const account = currentAccount();
    if (!account?.password && account?.autofill !== false) validateEnv();
  } catch (err) {
    log.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

export function parsePositiveInt(value: string, label: string): number {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${label} must be a positive integer (got "${value}")`);
  }
  return n;
}

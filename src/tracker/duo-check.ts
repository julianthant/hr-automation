import { dirname } from "node:path";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { duoCheckFile } from "./paths.js";
import { writeFileAtomic } from "./fs-atomic.js";
import { log } from "../utils/log.js";

// A timestamp of a completed UCPath sign-in step, never an enrollment claim.
export function rememberDuoCheck(dir: string, now = Date.now()): void {
  try {
    mkdirSync(dirname(duoCheckFile(dir)), { recursive: true });
    writeFileAtomic(duoCheckFile(dir), JSON.stringify(now));
  } catch {
    log.warn("Could not record the UCPath Duo check time.");
  }
}

export function readDuoCheck(dir: string): number | null {
  const file = duoCheckFile(dir);
  if (!existsSync(file)) return null;
  try {
    const value = Number(readFileSync(file, "utf8"));
    if (Number.isSafeInteger(value) && value > 0) return value;
    throw new Error("Invalid timestamp");
  } catch {
    log.warn("Could not read the UCPath Duo check time.");
    return null;
  }
}

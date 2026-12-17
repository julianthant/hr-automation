import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { rowsDir, uploadsDir, parseWorkflowDateFilename } from "../paths.js";
import { readJsonlStream } from "../jsonl.js";
import { log } from "../log.js";

export async function sweepOrphanUploadDirs(dir: string): Promise<number> {
  const uploadsRoot = uploadsDir(dir);
  if (!existsSync(uploadsRoot)) return 0;
  let removed = 0;
  let knownRunIds: Set<string>;
  try {
    knownRunIds = await readPrepRunIds(dir);
  } catch (err) {
    log.warn(
      `sweepOrphanUploadDirs: failed to read prep tracker rows: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 0;
  }
  let entries: string[];
  try {
    entries = readdirSync(uploadsRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return 0;
  }
  for (const name of entries) {
    if (knownRunIds.has(name)) continue;
    try {
      rmSync(join(uploadsRoot, name), { recursive: true, force: true });
      removed += 1;
    } catch (err) {
      log.warn(
        `sweepOrphanUploadDirs: failed to remove ${name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return removed;
}

async function readPrepRunIds(dir: string): Promise<Set<string>> {
  const runIds = new Set<string>();
  const rows = rowsDir(dir);
  if (!existsSync(rows)) return runIds;
  let files: string[];
  try {
    files = readdirSync(rows).filter(
      (f) =>
        (f.startsWith("emergency-contact-") || f.startsWith("oath-signature-")) &&
        parseWorkflowDateFilename(f) !== null,
    );
  } catch {
    return runIds;
  }
  for (const file of files) {
    try {
      for await (const entry of readJsonlStream<{
        runId?: string;
        data?: { mode?: string };
      }>(join(rows, file))) {
        if (entry.data?.mode === "prepare" && entry.runId) {
          runIds.add(entry.runId);
        }
      }
    } catch {
      continue;
    }
  }
  return runIds;
}

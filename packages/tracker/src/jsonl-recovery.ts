import {
  closeSync,
  existsSync,
  fsyncSync,
  ftruncateSync,
  openSync,
  readSync,
  readdirSync,
  statSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

import { logsDir, rowsDir, sessionsDir } from "./paths.js";

const SCAN_CHUNK_BYTES = 4096;

export function truncateToLastNewline(path: string): number {
  if (!existsSync(path)) return 0;
  const size = statSync(path).size;
  if (size === 0) return 0;
  const fd = openSync(path, "r+");
  try {
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    if (last[0] === 0x0a) return 0;

    let keep = 0;
    let pos = size;
    while (pos > 0) {
      const start = Math.max(0, pos - SCAN_CHUNK_BYTES);
      const chunk = Buffer.alloc(pos - start);
      readSync(fd, chunk, 0, chunk.length, start);
      const idx = chunk.lastIndexOf(0x0a);
      if (idx !== -1) {
        keep = start + idx + 1;
        break;
      }
      pos = start;
    }
    const tail = Buffer.alloc(size - keep);
    readSync(fd, tail, 0, tail.length, keep);
    try {
      JSON.parse(tail.toString("utf8"));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      ftruncateSync(fd, keep);
      fsyncSync(fd);
      return size - keep;
    }
    writeSync(fd, Buffer.from("\n"), 0, 1, size);
    fsyncSync(fd);
    return 0;
  } finally {
    closeSync(fd);
  }
}

export interface TornTailRecovery {
  path: string;
  bytesDropped: number;
}

export function recoverTornJsonlTails(dir: string): TornTailRecovery[] {
  const out: TornTailRecovery[] = [];
  for (const root of [rowsDir(dir), logsDir(dir), sessionsDir(dir)]) {
    if (!existsSync(root)) continue;
    for (const f of readdirSync(root)) {
      if (!f.endsWith(".jsonl")) continue;
      const path = join(root, f);
      const bytesDropped = truncateToLastNewline(path);
      if (bytesDropped > 0) out.push({ path, bytesDropped });
    }
  }
  return out;
}

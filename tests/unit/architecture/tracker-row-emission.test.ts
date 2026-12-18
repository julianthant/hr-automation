import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { listSourceFiles, stripCommentsPreserveLines } from "../../_utils/source-scanner.js";

import * as trackerBarrel from "@hr-automation/tracker/jsonl";

const ROOT = process.cwd();
const SRC_DIR = join(ROOT, "src");

const TRACK_EVENT_ALLOWLIST = new Set<string>([
  "packages/tracker/src/jsonl-io.ts",
  "packages/tracker/src/jsonl.ts",
  "packages/runtime/src/tracked-workflow.ts",
]);

const JSONL_WRITE_ALLOWLIST = new Set<string>([
  "packages/tracker/src/jsonl-io.ts",
  "packages/tracker/src/jsonl.ts",
  "packages/runtime/src/tracked-workflow.ts",
  "packages/tracker/src/session-events.ts",
  "packages/tracker/src/state/jsonl-source.ts",
  "packages/runtime/src/control/shared.ts",
  "packages/runtime/src/daemon/queue.ts",
]);

const SRC_FILES = [...listSourceFiles(SRC_DIR), ...listSourceFiles(join(ROOT, "apps/dashboard/src")), ...listSourceFiles(join(ROOT, "apps/server/src")), ...listSourceFiles(join(ROOT, "apps/worker/src")), ...listSourceFiles(join(ROOT, "packages"))];

test("emitTrackerRow is exported from the tracker barrel", () => {
  assert.equal(
    typeof (trackerBarrel as { emitTrackerRow?: unknown }).emitTrackerRow,
    "function",
    "packages/tracker/src/jsonl.ts must re-export emitTrackerRow",
  );
  assert.equal(
    typeof (trackerBarrel as { emitTrackerRowForDate?: unknown }).emitTrackerRowForDate,
    "function",
    "packages/tracker/src/jsonl.ts must re-export emitTrackerRowForDate",
  );
  assert.equal(
    typeof (trackerBarrel as { stampArchetypeForRow?: unknown }).stampArchetypeForRow,
    "function",
    "packages/tracker/src/jsonl.ts must re-export stampArchetypeForRow",
  );
});

test("no new production callers of legacy trackEvent / trackEventForDate", () => {
  const offenders: Array<{ file: string; line: number; match: string }> = [];
  const callPattern = /\btrackEvent(?:ForDate)?\s*\(/;

  for (const file of SRC_FILES) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (TRACK_EVENT_ALLOWLIST.has(rel)) continue;
    const raw = readFileSync(file, "utf8");
    const src = stripCommentsPreserveLines(raw);
    const lines = src.split("\n");
    lines.forEach((line, idx) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith("import ") || trimmed.startsWith("* ") || trimmed.startsWith("//")) return;
      if (callPattern.test(line)) {
        offenders.push({ file: rel, line: idx + 1, match: line.trim() });
      }
    });
  }

  assert.deepEqual(
    offenders,
    [],
    `Direct trackEvent/trackEventForDate call found — use emitTrackerRow + stampArchetypeForRow so the StampedData contract is enforced at compile time.\n` +
      offenders.map((o) => `  ${o.file}:${o.line}  ${o.match}`).join("\n"),
  );
});

test("no direct *.jsonl appendFile writes outside the allow-listed I/O modules", () => {
  const offenders: Array<{ file: string; line: number; match: string }> = [];
  const writePattern = /append(?:File|FileSync)\s*\([^)]*\.jsonl/;

  for (const file of SRC_FILES) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (JSONL_WRITE_ALLOWLIST.has(rel)) continue;
    const raw = readFileSync(file, "utf8");
    const src = stripCommentsPreserveLines(raw);
    const lines = src.split("\n");
    lines.forEach((line, idx) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith("//") || trimmed.startsWith("* ")) return;
      if (writePattern.test(line)) {
        offenders.push({ file: rel, line: idx + 1, match: line.trim() });
      }
    });
  }

  assert.deepEqual(
    offenders,
    [],
    `Direct *.jsonl append found outside the tracker I/O allowlist — go through emitTrackerRow instead.\n` +
      offenders.map((o) => `  ${o.file}:${o.line}  ${o.match}`).join("\n"),
  );
});

import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { listSourceFiles, stripCommentsPreserveLines } from "../../_utils/source-scanner.js";

const ROOT = process.cwd();
const SRC_DIR = join(ROOT, "src");
const ALL_SRC_FILES = [...listSourceFiles(SRC_DIR), ...listSourceFiles(join(ROOT, "apps/dashboard/src")), ...listSourceFiles(join(ROOT, "apps/server/src")), ...listSourceFiles(join(ROOT, "packages")), ...listSourceFiles(join(ROOT, "apps/worker/src"))];

const LEGACY_NAME_ALLOWLIST = new Set([
  "packages/runtime/src/run-registry.ts",
]);

test("no references to legacy `state.cancelTarget` or `state.currentRunController`", () => {
  const offenders: Array<{ file: string; line: number; match: string }> = [];
  const pattern = /\bstate\s*\.\s*(cancelTarget|currentRunController)\b/;
  for (const file of ALL_SRC_FILES) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (LEGACY_NAME_ALLOWLIST.has(rel)) continue;
    const raw = readFileSync(file, "utf8");
    const src = stripCommentsPreserveLines(raw);
    const lines = src.split("\n");
    lines.forEach((line, idx) => {
      if (!pattern.test(line)) return;
      offenders.push({ file: rel, line: idx + 1, match: line.trim() });
    });
  }

  assert.deepEqual(
    offenders,
    [],
    "Legacy `state.cancelTarget` / `state.currentRunController` reference reintroduced. " +
      "Phase 1 collapsed both into `state.activeRun: RunHandle | null` and " +
      "routes every cancel through `runRegistry.cancel(runId)`. " +
      "If you need to cancel a run, call `runRegistry.cancel(runId, { reason })`.\n" +
      offenders.map((o) => `  ${o.file}:${o.line}  ${o.match}`).join("\n"),
  );
});

test("no references to legacy in-process-runs API (`registerInProcessRun` / `unregisterInProcessRun` / `cancelInProcessRun`)", () => {
  const offenders: Array<{ file: string; line: number; match: string }> = [];
  const pattern = /\b(registerInProcessRun|unregisterInProcessRun|cancelInProcessRun)\b/;
  for (const file of ALL_SRC_FILES) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (LEGACY_NAME_ALLOWLIST.has(rel)) continue;
    const raw = readFileSync(file, "utf8");
    const src = stripCommentsPreserveLines(raw);
    const lines = src.split("\n");
    lines.forEach((line, idx) => {
      if (!pattern.test(line)) return;
      offenders.push({ file: rel, line: idx + 1, match: line.trim() });
    });
  }

  assert.deepEqual(
    offenders,
    [],
    "Legacy in-process-runs API reference reintroduced. " +
      "Phase 1 deleted `src/core/daemon/in-process-runs.ts` and routed every " +
      "in-process cancel through `runRegistry.cancel(runId)`. " +
      "Registration happens automatically inside `runOneItem` / `runWorkflow` — " +
      "callers never need to register/unregister manually.\n" +
      offenders.map((o) => `  ${o.file}:${o.line}  ${o.match}`).join("\n"),
  );
});

const KILL_CHROME_HARD_ALLOWLIST = new Set([
  "packages/runtime/src/run-registry.ts",
  "packages/runtime/src/kernel/run-workflow.ts",
  "packages/browser/src/session.ts",
  "packages/runtime/src/daemon/shutdown.ts",
]);

test("no direct `session.killChromeHard()` calls outside `runRegistry`/`shutdown` — route cancel through `runRegistry.cancel`", () => {
  const offenders: Array<{ file: string; line: number; match: string }> = [];
  const pattern = /\bkillChromeHard\s*\(/;
  for (const file of ALL_SRC_FILES) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (KILL_CHROME_HARD_ALLOWLIST.has(rel)) continue;
    const raw = readFileSync(file, "utf8");
    const src = stripCommentsPreserveLines(raw);
    const lines = src.split("\n");
    lines.forEach((line, idx) => {
      if (!pattern.test(line)) return;
      offenders.push({ file: rel, line: idx + 1, match: line.trim() });
    });
  }

  assert.deepEqual(
    offenders,
    [],
    "Direct `killChromeHard()` call found outside the allow-listed cancel-mechanism files. " +
      "Phase 1 made `killChromeHard` a watchdog fallback inside `runRegistry.cancel` — " +
      "callers asking to cancel a run should call `runRegistry.cancel(runId, { reason })` " +
      "and let the registry decide whether to hard-kill chromium.\n" +
      offenders.map((o) => `  ${o.file}:${o.line}  ${o.match}`).join("\n"),
  );
});

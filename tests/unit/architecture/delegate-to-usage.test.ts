import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { listSourceFiles, stripCommentsPreserveLines } from "../../_utils/source-scanner.js";

const ROOT = process.cwd();
const WORKFLOW_FILES = listSourceFiles(join(ROOT, "packages/workflows/src"));
assert.ok(WORKFLOW_FILES.some(file => file.endsWith("orchestrator.ts")));

test("no direct runWorkflow(..., { parentRunId }) calls inside workflow handlers — use ctx.delegateTo", () => {
  const offenders: Array<{ file: string; line: number; match: string }> = [];
  for (const file of WORKFLOW_FILES) {
    const rel = relative(ROOT, file);
    const raw = readFileSync(file, "utf8");
    const src = stripCommentsPreserveLines(raw);
    const lines = src.split("\n");
    lines.forEach((line, idx) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith("//") || trimmed.startsWith("* ") || trimmed.startsWith("import ")) return;
      if (!/\brunWorkflow\s*\(/.test(line)) return;
      const lookahead = lines.slice(idx, idx + 6).join("\n");
      if (!/\bparentRunId\b/.test(lookahead)) return;
      offenders.push({ file: rel, line: idx + 1, match: line.trim() });
    });
  }

  assert.deepEqual(
    offenders,
    [],
    `Direct runWorkflow(..., { parentRunId }) call found in a workflow file — use ctx.delegateTo / ctx.delegateToAll so the kernel owns parentRunId stamping, archetype derivation, pre-emit pending, and pristine-input persistence (Contracts 1+2+3).\n` +
      offenders.map((o) => `  ${o.file}:${o.line}  ${o.match}`).join("\n"),
  );
});

test("no direct ensureDaemonsAndEnqueue(..., { parentRunId }) calls inside workflow handlers — use ctx.delegateToAll", () => {
  const offenders: Array<{ file: string; line: number; match: string }> = [];
  for (const file of WORKFLOW_FILES) {
    const rel = relative(ROOT, file);
    const raw = readFileSync(file, "utf8");
    const src = stripCommentsPreserveLines(raw);
    const lines = src.split("\n");
    lines.forEach((line, idx) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith("//") || trimmed.startsWith("* ") || trimmed.startsWith("import ")) return;
      if (!/\bensureDaemonsAndEnqueue\s*\(/.test(line)) return;
      const lookahead = lines.slice(idx, idx + 12).join("\n");
      if (!/\bparentRunId\b/.test(lookahead)) return;
      offenders.push({ file: rel, line: idx + 1, match: line.trim() });
    });
  }

  assert.deepEqual(
    offenders,
    [],
    `Direct ensureDaemonsAndEnqueue(..., { parentRunId }) call found in a workflow file — use ctx.delegateToAll so the kernel owns parentRunId stamping, archetype derivation, pre-emit pending, and pristine-input persistence (Contracts 1+2+3).\n` +
      offenders.map((o) => `  ${o.file}:${o.line}  ${o.match}`).join("\n"),
  );
});

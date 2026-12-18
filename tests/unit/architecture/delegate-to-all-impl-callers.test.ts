import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { listSourceFiles, stripCommentsPreserveLines } from "../../_utils/source-scanner.js";

const ROOT = process.cwd();
const SRC_DIR = join(ROOT, "src");

const ALLOWED_CALLERS = new Set<string>([
  "packages/workflows/src/definitions/ocr/orchestrator.ts",
  "packages/services/src/ocr/fan-out.ts",
  "packages/operations/src/ocr/reocr-whole-pdf.ts",
]);

const IGNORED_FILES = new Set<string>([
  "packages/runtime/src/delegate.ts",
]);

test("delegateToAllImpl direct production callers stay limited to OCR orchestrator", () => {
  const offenders: Array<{ file: string; line: number; match: string }> = [];
  const callPattern = /\bdelegateToAllImpl(?:\s*<[^;\n]*?>)?\s*\(/;

  for (const file of [...listSourceFiles(SRC_DIR), ...listSourceFiles(join(ROOT, "apps/dashboard/src")), ...listSourceFiles(join(ROOT, "apps/server/src")), ...listSourceFiles(join(ROOT, "packages")), ...listSourceFiles(join(ROOT, "apps/worker/src"))]) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (IGNORED_FILES.has(rel) || ALLOWED_CALLERS.has(rel)) continue;

    const src = stripCommentsPreserveLines(readFileSync(file, "utf8"));
    const lines = src.split("\n");

    lines.forEach((line, idx) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith("import ")) return;
      if (!callPattern.test(line)) return;
      offenders.push({ file: rel, line: idx + 1, match: line.trim() });
    });
  }

  assert.deepEqual(
    offenders,
    [],
    `delegateToAllImpl is an OCR-orchestrator-only escape hatch. New production callers should use ctx.delegateToAll, or promote the internal hooks to the public options object with explicit tests.\n` +
      offenders.map((o) => `  ${o.file}:${o.line}  ${o.match}`).join("\n"),
  );
});

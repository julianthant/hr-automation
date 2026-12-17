import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "packages/workflows/src/definitions");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) out.push(full);
  }
  return out;
}

function workflowName(absPath: string): string | null {
  const rel = relative(ROOT, absPath).replaceAll("\\", "/");
  const match = rel.match(/^packages\/workflows\/src\/definitions\/([^/]+)\//);
  return match?.[1] ?? null;
}

function resolveRelativeImport(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), spec.replace(/\.js$/, ""));
  const candidates = [
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function isAllowedWorkflowEntrypoint(target: string): boolean {
  const rel = relative(ROOT, target).replaceAll("\\", "/");
  return /^packages\/workflows\/src\/definitions\/[^/]+\/(index|workflow)\.ts$/.test(rel);
}

describe("workflow boundary ownership", () => {
  it("does not import workflow-owned internal helpers across workflow boundaries", () => {
    const violations: string[] = [];
    const files = walk(SRC);
    assert.ok(files.some(file => workflowName(file) === "i9-check"));
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      const importerWorkflow = workflowName(file);
      const importRegex = /from\s+["']([^"']+)["']/g;
      for (const match of source.matchAll(importRegex)) {
        const target = resolveRelativeImport(file, match[1]);
        if (!target) continue;
        const targetWorkflow = workflowName(target);
        if (!targetWorkflow) continue;
        if (isAllowedWorkflowEntrypoint(target)) continue;
        if (importerWorkflow === targetWorkflow) continue;
        violations.push(`${relative(ROOT, file)} imports ${relative(ROOT, target)}`);
      }
    }
    assert.deepEqual(violations.sort(), []);
  });
});

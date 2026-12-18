import { test } from "vitest";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const WORKFLOWS_DIR = join(process.cwd(), "packages/workflows/src/definitions");

function workflowDirs(): string[] {
  return readdirSync(WORKFLOWS_DIR).filter((name) => {
    const full = join(WORKFLOWS_DIR, name);
    return statSync(full).isDirectory();
  });
}

for (const dir of workflowDirs()) {
  const workflowFile = join(WORKFLOWS_DIR, dir, "workflow.ts");
  let src: string;
  try {
    src = readFileSync(workflowFile, "utf8");
  } catch {
    continue;
  }

  if (!src.includes("defineWorkflow(")) continue;

  test(`${dir}/workflow.ts declares archetype in defineWorkflow`, () => {
    const hasLiteralArchetype = /archetype:\s*["'](single|preview|operation)["']/.test(src);
    const hasResolverArchetype = /archetype:\s*(\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>/.test(src);
    assert.ok(
      hasLiteralArchetype || hasResolverArchetype,
      `packages/workflows/src/definitions/${dir}/workflow.ts calls defineWorkflow but does not declare 'archetype:'. ` +
        `Add 'archetype: "single"|"preview"|"operation"' to the config object ` +
        `(or a resolver: 'archetype: (input) => ...').`,
    );
  });
}

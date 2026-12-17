import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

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

function rel(path: string): string {
  return normalize(relative(ROOT, path)).replaceAll("\\", "/");
}

function resolveRelativeImport(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), spec.replace(/\.js$/, ""));
  const candidates = [
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    resolve(dirname(fromFile), spec),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function importSpecs(source: string): string[] {
  const specs: string[] = [];
  const importRegex = /from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of source.matchAll(importRegex)) {
    specs.push(match[1] ?? match[2]);
  }
  return specs;
}

describe("control module layering", () => {
  it("does not leave workflow action or ops handlers under tracker/dashboard", () => {
    const legacyDirs = [
      "src/tracker/dashboard/hono",
      "src/tracker/dashboard/server.ts",
      "src/tracker/dashboard/actions",
      "src/tracker/dashboard/ops",
    ].filter((path) => existsSync(join(ROOT, path)));
    assert.deepEqual(legacyDirs, []);
  });

  it("keeps src/control above core/tracker with dashboard composition as the only inward caller", () => {
    const violations: string[] = [];
    for (const file of [...walk(SRC), ...walk(join(ROOT, "apps/server/src")), ...walk(join(ROOT, "packages"))]) {
      const source = readFileSync(file, "utf8");
      const importer = rel(file);
      const isTracker = importer.startsWith("src/tracker/") || importer.startsWith("packages/tracker/");
      for (const spec of importSpecs(source)) {
        if (isTracker && (spec === "hono" || spec.startsWith("@hono/"))) {
          violations.push(`${importer} imports HTTP framework ${spec}`);
        }
        if ((importer.startsWith("src/control/") || isTracker) && spec.startsWith("@hr-automation/server")) {
          violations.push(`${importer} imports HTTP adapter ${spec}`);
        }
        const target = resolveRelativeImport(file, spec);
        if (!target) continue;
        const imported = rel(target);

        if (
          imported.startsWith("src/control/") &&
          !importer.startsWith("src/control/") &&
          importer !== "src/dashboard-runtime.ts"
        ) {
          violations.push(`${importer} imports ${imported}`);
        }

        if (
          (importer.startsWith("src/control/") && imported.startsWith("src/dashboard/")) ||
          ((importer.startsWith("src/control/") || isTracker) && imported.startsWith("apps/server/"))
        ) {
          violations.push(`${importer} imports UI/HTTP adapter ${imported}`);
        }

        if (importer.startsWith("src/core/") && imported.startsWith("src/control/")) {
          violations.push(`${importer} imports ${imported}`);
        }
      }
    }
    assert.deepEqual(violations.sort(), []);
  });
});

import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const roots = ["tooling", "apps/desktop/src", "apps/dashboard/src", "apps/server/src", "apps/worker/src", "packages"];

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
  return relative(ROOT, path).replaceAll("\\", "/");
}

const KEBAB_TS = /^[a-z0-9][a-z0-9.-]*\.(ts|tsx)$/;

const DASHBOARD_PASCAL_TSX = /^[A-Z][a-zA-Z0-9]*\.tsx$/;

const DASHBOARD_HOOK = /^use[A-Z][a-zA-Z0-9]*\.(ts|tsx)$/;

function isAllowedDashboardBasename(basename: string): boolean {
  return (
    KEBAB_TS.test(basename) ||
    DASHBOARD_PASCAL_TSX.test(basename) ||
    DASHBOARD_HOOK.test(basename)
  );
}

describe("codebase conventions", () => {
  it("does not add default exports in src", () => {
    const violations = roots.flatMap(root => walk(join(ROOT, root)))
      .filter((file) => !rel(file).startsWith("apps/dashboard/src/"))
      .filter((file) => /\bexport\s+default\b/.test(readFileSync(file, "utf8")))
      .map(rel)
      .sort();
    assert.deepEqual(violations, []);
  });

  it("does not call process.removeAllListeners for SIGINT or SIGTERM", () => {
    const violations = roots.flatMap(root => walk(join(ROOT, root)))
      .filter((file) => /removeAllListeners\(["']SIG(INT|TERM)["']\)/.test(readFileSync(file, "utf8")))
      .map(rel)
      .sort();
    assert.deepEqual(violations, []);
  });

  it("keeps production console logging behind the shared logger or explicit CLI/scripts", () => {
    const allowed = [
      "packages/tracker/src/log.ts",
      "apps/server/src/cli.ts",
      "apps/worker/src/main.ts",
      "tooling/",
      "/scripts/",
      "apps/dashboard/src/",
      "packages/tracker/src/files/render-pages.ts",
    ];
    const violations = roots.flatMap(root => walk(join(ROOT, root)))
      .filter((file) => {
        const path = rel(file);
        return !allowed.some((prefix) => path.startsWith(prefix) || path.includes(prefix) || path === prefix);
      })
      .filter((file) => /\bconsole\.\w+/.test(readFileSync(file, "utf8")))
      .filter((file) => {
        const content = readFileSync(file, "utf8");
        const withoutComments = content
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/[^\n]*/g, "");
        return /\bconsole\.\w+/.test(withoutComments);
      })
      .map(rel)
      .sort();
    assert.deepEqual(violations, []);
  });

  it("does not place .tsx files outside apps/dashboard/src/", () => {
    const violations = roots.flatMap(root => walk(join(ROOT, root)))
      .filter((file) => !rel(file).startsWith("apps/dashboard/src/"))
      .filter((file) => file.endsWith(".tsx"))
      .map(rel)
      .sort();
    assert.deepEqual(violations, [], "found .tsx files outside apps/dashboard/src/");
  });

  it("keeps src filenames aligned with naming rules (kebab-case outside dashboard; React patterns inside dashboard)", () => {
    const violations: string[] = [];
    for (const file of roots.flatMap(root => walk(join(ROOT, root)))) {
      const path = rel(file);
      const basename = path.split("/").pop() ?? "";
      const inDashboard = path.startsWith("apps/dashboard/src/");
      if (inDashboard) {
        if (!isAllowedDashboardBasename(basename)) {
          violations.push(`${path} — use PascalCase.tsx, useHook.ts, or kebab-case`);
        }
      } else if (!KEBAB_TS.test(basename)) {
        violations.push(`${path} — use kebab-case only under src/ (not inside apps/dashboard/src/)`);
      }
    }
    assert.deepEqual(violations.sort(), []);
  });
});

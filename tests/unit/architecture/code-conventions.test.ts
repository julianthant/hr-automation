import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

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
  return relative(ROOT, path).replaceAll("\\", "/");
}

/** Kebab-case file stem + .ts / .tsx (no uppercase). */
const KEBAB_TS = /^[a-z0-9][a-z0-9.-]*\.(ts|tsx)$/;

/** Dashboard: PascalCase component modules. */
const DASHBOARD_PASCAL_TSX = /^[A-Z][a-zA-Z0-9]*\.tsx$/;

/** Dashboard: useThing hook modules. */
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
    const violations = [...walk(SRC), ...walk(join(ROOT, "apps/dashboard/src")), ...walk(join(ROOT, "apps/server/src")), ...walk(join(ROOT, "apps/worker/src")), ...walk(join(ROOT, "packages"))]
      .filter((file) => !rel(file).startsWith("apps/dashboard/src/"))
      .filter((file) => /\bexport\s+default\b/.test(readFileSync(file, "utf8")))
      .map(rel)
      .sort();
    assert.deepEqual(violations, []);
  });

  it("does not call process.removeAllListeners for SIGINT or SIGTERM", () => {
    const violations = [...walk(SRC), ...walk(join(ROOT, "apps/dashboard/src")), ...walk(join(ROOT, "apps/server/src")), ...walk(join(ROOT, "apps/worker/src")), ...walk(join(ROOT, "packages"))]
      .filter((file) => /removeAllListeners\(["']SIG(INT|TERM)["']\)/.test(readFileSync(file, "utf8")))
      .map(rel)
      .sort();
    assert.deepEqual(violations, []);
  });

  it("keeps production console logging behind the shared logger or explicit CLI/scripts", () => {
    const allowed = [
      "packages/tracker/src/log.ts",
      "src/cli.ts",
      "src/cli-daemon.ts",
      "src/scripts/",
      "/scripts/",
      // Browser-side React SPA — log.* uses Node AsyncLocalStorage and is unavailable
      // in the browser. console.warn/error are the correct idiom for client-side diagnostics.
      "apps/dashboard/src/",
      // render-pages.ts monkey-patches console.warn to suppress noisy pdfjs "Indexing all
      // PDF objects" warnings — this is intentional and tested in ocr/orchestrator.test.ts.
      "packages/tracker/src/files/render-pages.ts",
    ];
    // Broadened from (log|warn|error|info|debug) to \w+ to catch all console methods:
    // table/dir/trace/group/time/count/assert/clear/groupCollapsed/groupEnd, etc.
    const violations = [...walk(SRC), ...walk(join(ROOT, "apps/dashboard/src")), ...walk(join(ROOT, "apps/server/src")), ...walk(join(ROOT, "apps/worker/src")), ...walk(join(ROOT, "packages"))]
      .filter((file) => {
        const path = rel(file);
        return !allowed.some((prefix) => path.startsWith(prefix) || path.includes(prefix) || path === prefix);
      })
      .filter((file) => /\bconsole\.\w+/.test(readFileSync(file, "utf8")))
      // Exclude comment-only mentions (JSDoc / inline comments describing the allowed paths).
      // The regex above is intentionally broad — filter out comment-only occurrences to avoid
      // false positives from doc comments that reference console methods by name.
      .filter((file) => {
        const content = readFileSync(file, "utf8");
        // Strip both block comments (/** */ / /* */) and single-line (//) comments,
        // then check for live console usage in the remaining code.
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
    const violations = [...walk(SRC), ...walk(join(ROOT, "apps/dashboard/src")), ...walk(join(ROOT, "apps/server/src")), ...walk(join(ROOT, "apps/worker/src")), ...walk(join(ROOT, "packages"))]
      .filter((file) => !rel(file).startsWith("apps/dashboard/src/"))
      .filter((file) => file.endsWith(".tsx"))
      .map(rel)
      .sort();
    assert.deepEqual(violations, [], "found .tsx files outside apps/dashboard/src/");
  });

  it("keeps src filenames aligned with naming rules (kebab-case outside dashboard; React patterns inside dashboard)", () => {
    const violations: string[] = [];
    for (const file of [...walk(SRC), ...walk(join(ROOT, "apps/dashboard/src")), ...walk(join(ROOT, "apps/server/src")), ...walk(join(ROOT, "apps/worker/src")), ...walk(join(ROOT, "packages"))]) {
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

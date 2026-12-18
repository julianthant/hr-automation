import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..", "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const eslintConfig = readFileSync(join(root, "eslint.config.js"), "utf8");

describe("gate coverage", () => {
  it("typecheck:all composes the backend AND dashboard tsc programs", () => {
    const script = pkg.scripts["typecheck:all"];
    assert.ok(script, "package.json must keep a typecheck:all script");
    assert.match(script, /tsc --noEmit/, "typecheck:all must run the backend program");
    assert.match(
      script,
      /-p apps\/dashboard\/tsconfig\.json/,
      "typecheck:all must also run the dashboard project — the root tsconfig excludes apps/dashboard/src, so dropping this silently un-gates the frontend",
    );
  });

  it("typecheck:dashboard targets the dashboard project", () => {
    assert.match(
      pkg.scripts["typecheck:dashboard"] ?? "",
      /-p apps\/dashboard\/tsconfig\.json/,
      "typecheck:dashboard must run tsc against apps/dashboard/tsconfig.json",
    );
  });

  it("the dashboard tsconfig the gates point at exists", () => {
    assert.ok(existsSync(join(root, "apps", "dashboard", "tsconfig.json")));
  });

  it("lint fails on warnings — the zero-warning ratchet stays ratcheted", () => {
    assert.match(
      pkg.scripts.lint ?? "",
      /--max-warnings 0/,
      "npm run lint must carry --max-warnings 0; without it new warnings accumulate invisibly",
    );
  });

  it("requires clean test lint alongside the frozen legacy ratchet in CI", () => {
    assert.equal(pkg.scripts["lint:tests"], "eslint tests --max-warnings 0");
    const ci = readFileSync(join(root, ".github", "workflows", "test.yml"), "utf8");
    assert.match(ci, /^ +run: npm run lint:tests\s*$/m);
    assert.match(ci, /^ +run: npm run lint:legacy-tests-ratchet\s*$/m);
  });

  it("keeps the four coexistence lint gates wired to their exact debt policies", () => {
    assert.equal(pkg.scripts.lint, [
      "eslint tooling scripts/architecture scripts/rebuild apps/desktop/src --max-warnings 0",
      "apps/dashboard/src apps/dashboard/vite.config.ts apps/server/src apps/worker/src packages",
    ].join(" "));
    assert.match(pkg.scripts["lint:rebuild"] ?? "", /lint-scope\.ts source --max-warnings 0/);
    assert.match(pkg.scripts["lint:rebuild-tests"] ?? "", /lint-scope\.ts tests --max-warnings 0/);
    assert.match(pkg.scripts["lint:legacy-tests-ratchet"] ?? "", /legacy-test-lint-ratchet\.ts/);
    assert.doesNotMatch(Object.values(pkg.scripts).join("\n"), /--no-error-on-unmatched-pattern/);
  });

  it("keeps ESLint config coverage ready for both rebuild runtime environments", () => {
    assert.match(eslintConfig, /files:\s*\["temp_src\/\*\*\/\*\.ts"\]/);
    assert.match(eslintConfig, /temp_src\/dashboard\/\*\*\/\*\.tsx/);
    assert.match(eslintConfig, /files:\s*\["scripts\/rebuild\/\*\*\/\*\.ts"\]/);
  });

  it("keeps rebuild test and coverage gates registered", () => {
    assert.match(pkg.scripts["test:rebuild"] ?? "", /run-rebuild-tests\.ts/);
    assert.match(pkg.scripts["test:coverage"] ?? "", /run-rebuild-tests\.ts --coverage/);
    assert.match(pkg.scripts["test:coverage"] ?? "", /suite-size\.ts/);
  });
});

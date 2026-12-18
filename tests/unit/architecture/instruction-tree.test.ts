import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import preservation from "../../../config/rebuild/legacy-preservation.json" with { type: "json" };
import { gitVisibleFiles } from "./helpers/guard-files.js";

const guides = [
  "AGENTS.md",
  "apps/dashboard/AGENTS.md",
  "packages/runtime/AGENTS.md",
  "packages/systems/AGENTS.md",
  "packages/tracker/AGENTS.md",
  "packages/workflows/AGENTS.md",
  "tests/AGENTS.md",
];

const retiredReference = /lesson entry|lessons\.md|parseLessonsMarkdown|lessons-format\.test|(?<!\.)[/\\]CLAUDE\.md|custom-hr-lesson\b/i;

describe("repository instructions", () => {
  it("keeps the reviewed guide locations and a single root pointer", () => {
    const files = gitVisibleFiles(["."]);
    assert.deepEqual(files.filter(path => /(?:^|\/)AGENTS\.md$/i.test(path)), guides);
    assert.deepEqual(files.filter(path => /(?:^|\/)(?:CLAUDE|LESSONS)\.md$/i.test(path)), ["CLAUDE.md"]);
    assert.equal(readFileSync("CLAUDE.md", "utf8").trim(), "See [AGENTS.md](AGENTS.md) for repository instructions.");
    assert.deepEqual(files.filter(path => /(?:^|\/)(?:custom-hr-lesson(?:-audit)?\/|lessons-format\.test\.)/i.test(path)), []);
  });

  it("keeps only the three reviewed repository skills and their support files", () => {
    assert.deepEqual(gitVisibleFiles([".agents", ".codex"]), [
      ".agents/skills/custom-hr-e2e-test/SKILL.md",
      ".agents/skills/custom-hr-e2e-test/evals/evals.json",
      ".agents/skills/custom-hr-selector-map/SKILL.md",
      ".agents/skills/custom-hr-workflow-scaffold/SKILL.md",
    ]);
  });

  it("accounts for the old format test by its original path", () => {
    const path = "tests/unit/scripts/lessons-format.test.ts";
    const tests = preservation.roots.find(root => root.root === "tests");
    assert.ok(tests?.files.includes(path));
    assert.ok(preservation.authorizedTestRetirements.includes(path));
  });

  it("distinguishes a root pointer link from nested guides and obsolete tools", () => {
    assert.doesNotMatch("../../CLAUDE.md", retiredReference);
    for (const reference of ["src/core/CLAUDE.md", "systems/LESSONS.md", "parseLessonsMarkdown", "custom-hr-lesson-audit"]) {
      assert.match(reference, retiredReference);
    }
  });

  it("keeps retired instructions out of discovery, authoring and selector tools", () => {
    const paths = gitVisibleFiles([
      ...guides, ".agents", ".github", ".githooks", ".npmrc", "package.json", "README.md", "docs/README.md",
      "docs/engineering", "docs/workflow", "docs/guides", "tooling", "scripts", "tests/unit/scripts",
      "data/documents/make-e2e-roster.mjs",
      "apps/dashboard/src/components/dev/rebuild-demo/demo-evidence-wire.ts", "config/workflow-design/data-bank",
      "packages/systems/src/*/selectors.json", "packages/systems/src/*/SELECTORS.md",
    ]);
    const active = paths.filter(path =>
      /(?:\.(?:md|[cm]?[jt]sx?|json|sh|ps1|ya?ml)|^\.npmrc|^\.githooks\/pre-commit)$/i.test(path));
    assert.ok(active.includes(".githooks/pre-commit"));
    assert.ok(active.includes("tooling/selectors/search.ts"));
    assert.ok(active.includes(".github/pull_request_template.md"));
    assert.ok(active.includes("packages/systems/src/ucpath/SELECTORS.md"));
    assert.ok(active.includes("docs/guides/dashboard-operations.md"));
    assert.ok(active.includes("docs/guides/roster-checks.md"));
    assert.deepEqual(active.filter(path => retiredReference.test(readFileSync(path, "utf8"))), []);
    const staleSkill = /\.claude[/\\]skills[/\\]|dashboard-cli\.sh|custom-consistency-audit|custom-hr-(?:dashboard-(?:consistency|run)|tree-guard|crm-check|eid-extract)[/\\]/i;
    assert.deepEqual(active.filter(path => staleSkill.test(readFileSync(path, "utf8"))), []);
    const retiredTool = /\.codex[/\\](?:agents|hooks)|architecture-guard\.toml|(?:scan-secrets|warn-large-files)\.sh/i;
    assert.deepEqual(active.filter(path => retiredTool.test(readFileSync(path, "utf8"))), []);
  });
});

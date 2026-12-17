import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import manifest from "../../../config/rebuild/legacy-preservation.json" with { type: "json" };
import { REPO_ROOT, gitVisibleFiles } from "./helpers/guard-files.js";

const moved = new Map([
  ["src/control/ops/emit-inherited.ts", "src/tracker/emit-inherited.ts"],
  ["src/domain/run-options.ts", "packages/contracts/src/run-options.ts"],
  ["src/tracker/dashboard.ts", "src/dashboard-runtime.ts"],
  ["src/tracker/dashboard/server.ts", "apps/server/src/server.ts"],
  ["src/tracker/dashboard/hono/memo.ts", "src/tracker/dashboard/memo.ts"],
  ["src/tracker/dashboard/hono/routes/entries-payload.ts", "src/tracker/dashboard/entries-payload.ts"],
]);

const relocated = new Map([
  ["src/workflows/crm-doc-download/schema.ts", "packages/contracts/src/inputs/crm-doc-download.ts"],
  ["src/workflows/kronos-pay-rule/schema.ts", "packages/contracts/src/inputs/kronos-pay-rule.ts"],
  ["src/workflows/oath-signature/schema.ts", "packages/contracts/src/inputs/oath-signature.ts"],
  ["src/workflows/person-lookup/schema.ts", "packages/contracts/src/inputs/person-lookup.ts"],
  ["src/workflows/process-eid/schema.ts", "packages/contracts/src/inputs/process-eid.ts"],
  ["src/workflows/work-study/schema.ts", "packages/contracts/src/inputs/work-study.ts"],
  ["src/domain/identity/person-name.ts", "packages/domain/src/identity/person-name.ts"],
  ["src/domain/delegation-input-fragments.ts", "packages/contracts/src/inputs/delegation.ts"],
  ["src/dashboard/lib/input-run-registry.ts", "packages/contracts/src/input-run-registry.ts"],
  ["src/tracker/batch-display-ordinal.ts", "packages/tracker/src/batch-display-ordinal.ts"],
  ["src/tracker/compaction.ts", "packages/tracker/src/compaction.ts"],
  ["src/tracker/dashboard/entries-payload.ts", "packages/tracker/src/dashboard/entries-payload.ts"],
  ["src/tracker/dashboard/failures.ts", "packages/tracker/src/dashboard/failures.ts"],
  ["src/tracker/dashboard/memo.ts", "packages/tracker/src/dashboard/memo.ts"],
  ["src/tracker/dashboard/ocr-status.ts", "packages/domain/src/ocr-status.ts"],
  ["src/tracker/dashboard/prep-rows.ts", "packages/domain/src/prep-rows.ts"],
  ["src/tracker/dashboard/run-timelines.ts", "packages/tracker/src/dashboard/run-timelines.ts"],
  ["src/tracker/dashboard/screenshots.ts", "packages/tracker/src/dashboard/screenshots.ts"],
  ["src/tracker/dashboard/search.ts", "packages/tracker/src/dashboard/search.ts"],
  ["src/tracker/dashboard/selector-warnings.ts", "packages/tracker/src/dashboard/selector-warnings.ts"],
  ["src/tracker/dashboard/session-state.ts", "packages/tracker/src/dashboard/session-state.ts"],
  ["src/tracker/deletions/store.ts", "packages/tracker/src/deletions/store.ts"],
  ["src/tracker/deletions/types.ts", "packages/tracker/src/deletions/types.ts"],
  ["src/tracker/deletions/visible.ts", "packages/tracker/src/deletions/visible.ts"],
  ["src/tracker/emit-inherited.ts", "packages/tracker/src/emit-inherited.ts"],
  ["src/tracker/files/file-id.ts", "packages/contracts/src/file-id.ts"],
  ["src/tracker/files/files.ts", "packages/tracker/src/files/files.ts"],
  ["src/tracker/files/pdf-cache.ts", "packages/tracker/src/files/pdf-cache.ts"],
  ["src/tracker/files/register-download.ts", "packages/tracker/src/files/register-download.ts"],
  ["src/tracker/find-latest-entry.ts", "packages/tracker/src/find-latest-entry.ts"],
  ["src/tracker/fs-atomic.ts", "packages/tracker/src/fs-atomic.ts"],
  ["src/tracker/jsonl-cleanup.ts", "packages/tracker/src/jsonl-cleanup.ts"],
  ["src/tracker/jsonl-core.ts", "packages/tracker/src/jsonl-core.ts"],
  ["src/tracker/jsonl-io.ts", "packages/tracker/src/jsonl-io.ts"],
  ["src/tracker/jsonl-lock.ts", "packages/tracker/src/jsonl-lock.ts"],
  ["src/tracker/jsonl-recovery.ts", "packages/tracker/src/jsonl-recovery.ts"],
  ["src/tracker/jsonl.ts", "packages/tracker/src/jsonl.ts"],
  ["src/tracker/locked.ts", "packages/tracker/src/locked.ts"],
  ["src/tracker/log-sink.ts", "packages/tracker/src/log-sink.ts"],
  ["src/tracker/paths.ts", "packages/tracker/src/paths.ts"],
  ["src/tracker/queue-row-count.ts", "packages/domain/src/queue-row-count.ts"],
  ["src/tracker/queue-surfaces.ts", "packages/domain/src/queue-surfaces.ts"],
  ["src/tracker/row-lifecycle-debug.ts", "packages/tracker/src/row-lifecycle-debug.ts"],
  ["src/tracker/session-event-types.ts", "packages/contracts/src/session-events.ts"],
  ["src/tracker/session-events.ts", "packages/tracker/src/session-events.ts"],
  ["src/tracker/settings/schema.ts", "packages/tracker/src/settings/schema.ts"],
  ["src/tracker/settings/store.ts", "packages/tracker/src/settings/store.ts"],
  ["src/tracker/state/apply.ts", "packages/tracker/src/state/apply.ts"],
  ["src/tracker/state/cleanup.ts", "packages/tracker/src/state/cleanup.ts"],
  ["src/tracker/state/db.ts", "packages/tracker/src/state/db.ts"],
  ["src/tracker/state/file-queries.ts", "packages/tracker/src/state/file-queries.ts"],
  ["src/tracker/state/jsonl-source.ts", "packages/tracker/src/state/jsonl-source.ts"],
  ["src/tracker/state/ocr-approval-store.ts", "packages/tracker/src/state/ocr-approval-store.ts"],
  ["src/tracker/state/ocr-prepare-input-store.ts", "packages/tracker/src/state/ocr-prepare-input-store.ts"],
  ["src/tracker/state/queries.ts", "packages/tracker/src/state/queries.ts"],
  ["src/tracker/state/queries/cross-midnight.ts", "packages/tracker/src/state/queries/cross-midnight.ts"],
  ["src/tracker/state/queries/entries-payload.ts", "packages/tracker/src/state/queries/entries-payload.ts"],
  ["src/tracker/state/queries/health.ts", "packages/tracker/src/state/queries/health.ts"],
  ["src/tracker/state/queries/index.ts", "packages/tracker/src/state/queries/index.ts"],
  ["src/tracker/state/queries/logs.ts", "packages/tracker/src/state/queries/logs.ts"],
  ["src/tracker/state/queries/prior-entries.ts", "packages/tracker/src/state/queries/prior-entries.ts"],
  ["src/tracker/state/queries/run-events.ts", "packages/tracker/src/state/queries/run-events.ts"],
  ["src/tracker/state/queries/runs.ts", "packages/tracker/src/state/queries/runs.ts"],
  ["src/tracker/state/queries/session-events.ts", "packages/tracker/src/state/queries/session-events.ts"],
  ["src/tracker/state/queries/statements.ts", "packages/tracker/src/state/queries/statements.ts"],
  ["src/tracker/state/rebuild.ts", "packages/tracker/src/state/rebuild.ts"],
  ["src/tracker/state/runtime.ts", "packages/tracker/src/state/runtime.ts"],
  ["src/tracker/state/schema.ts", "packages/tracker/src/state/schema.ts"],
  ["src/tracker/state/screenshot-sweep.ts", "packages/tracker/src/state/screenshot-sweep.ts"],
  ["src/tracker/state/source-path.ts", "packages/tracker/src/state/source-path.ts"],
  ["src/tracker/state/types.ts", "packages/tracker/src/state/types.ts"],
  ["src/tracker/tail-incremental.ts", "packages/tracker/src/tail-incremental.ts"],
  ["src/tracker/tasks/store.ts", "packages/tracker/src/tasks/store.ts"],
  ["src/tracker/tasks/types.ts", "packages/contracts/src/tasks.ts"],
  ["src/tracker/test-caches.ts", "packages/tracker/src/test-caches.ts"],
  ["src/utils/log-context.ts", "packages/tracker/src/log-context.ts"],
  ["src/infra/sqlite/index.ts", "packages/platform/src/sqlite.ts"],
  ["src/services/ocr/render-pages.ts", "packages/tracker/src/files/render-pages.ts"],
  ["src/utils/log.ts", "packages/tracker/src/log.ts"],
  ["src/domain/workflow-runtime/registry.ts", "packages/domain/src/workflow-runtime/registry.ts"],
  ["src/domain/dashboard-run-surfaces.ts", "packages/domain/src/dashboard-run-surfaces.ts"],
  ["src/domain/queue-row-presentation.ts", "packages/domain/src/queue-row-presentation.ts"],
  ["src/domain/queue-row-status.ts", "packages/domain/src/queue-row-status.ts"],
  ["src/domain/settings/types.ts", "packages/domain/src/settings/types.ts"],
  ["src/domain/row-archetype.ts", "packages/domain/src/row-archetype.ts"],
  ["src/domain/tracker-terminal-display.ts", "packages/domain/src/tracker-terminal-display.ts"],
  ["src/domain/idle-refresh.ts", "packages/domain/src/idle-refresh.ts"],
  ["src/domain/log-events.ts", "packages/domain/src/log-events.ts"],
  ["src/domain/identity/eid.ts", "packages/domain/src/identity/eid.ts"],
  ["src/domain/queue-trace-id.ts", "packages/domain/src/queue-trace-id.ts"],
  ["src/domain/workflow-runtime/default-policy.ts", "packages/domain/src/workflow-runtime/default-policy.ts"],
  ["src/domain/workflow-runtime/types.ts", "packages/domain/src/workflow-runtime/types.ts"],
  ["src/domain/queue-row-kind.ts", "packages/domain/src/queue-row-kind.ts"],
  ["src/domain/queue-title.ts", "packages/domain/src/queue-title.ts"],
  ["src/domain/workflow-presentation/resolve.ts", "packages/domain/src/workflow-presentation/resolve.ts"],
  ["src/domain/workflow-presentation/types.ts", "packages/domain/src/workflow-presentation/types.ts"],
  ["src/domain/workflow-presentation/schemes.ts", "packages/domain/src/workflow-presentation/schemes.ts"],
  ["src/domain/workflow-presentation/template.ts", "packages/domain/src/workflow-presentation/template.ts"],
]);

function currentSource(path: string) {
  const original = moved.get(path) ?? path.replace(/^src\/tracker\/dashboard\/hono\//, "apps/server/src/http/");
  return relocated.get(original) ?? original;
}

describe("legacy source and test preservation", () => {
  it("preserves every path in the frozen pre-split baseline inventory", () => {
    assert.match(manifest.baselineCommit, /^[a-f0-9]{40}$/);
    const visible = new Set(gitVisibleFiles(["src", "apps/server", "packages"]));
    const destinations = new Set<string>();
    for (const root of manifest.roots) {
      assert.ok(root.files.length > 0, `${root.root}: non-empty frozen inventory`);
      assert.equal(new Set(root.files).size, root.files.length, `${root.root}: duplicate path`);
      for (const path of root.files) {
        if (root.root === "tests" && manifest.authorizedTestRetirements.includes(path)) {
          assert.equal(existsSync(join(REPO_ROOT, path)), false, "retired test still present: " + path);
          continue;
        }
        const current = currentSource(path);
        if (current !== path) {
          assert.ok(visible.has(current), current);
          assert.equal(existsSync(join(REPO_ROOT, path)), false, path);
          assert.equal(destinations.has(current), false, current);
          destinations.add(current);
        }
        assert.ok(existsSync(join(REPO_ROOT, current)), `legacy path deleted before authorized retirement: ${path}`);
      }
    }
  });

  it("keeps legacy Vitest projects runnable through initial cutover", () => {
    const config = readFileSync(join(REPO_ROOT, "vitest.config.ts"), "utf8");
    for (const project of manifest.legacyVitestProjects) {
      assert.match(config, new RegExp(`name:\\s*["']${project}["']`));
    }
    assert.equal(manifest.retirementRequiresOperatorAuthorization, true);
    assert.equal(manifest.preservationMode, "through-initial-cutover");
  });

  it("retains valid hashes for every TypeScript path in the frozen preservation snapshot", () => {
    assert.equal(manifest.runtimeIsolation.sourceRoot, "src");
    const sourceRoot = manifest.roots.find(({ root }) => root === manifest.runtimeIsolation.sourceRoot);
    assert.ok(sourceRoot, "src preservation root must exist");
    const expected = sourceRoot.files.filter((path) => path.endsWith(".ts") || path.endsWith(".tsx")).sort();
    const hashed = Object.keys(manifest.runtimeIsolation.files);
    assert.ok(hashed.length >= expected.length);
    for (const path of expected) assert.ok(hashed.includes(path), `${path}: baseline hash missing`);
    for (const [path, expectedHash] of Object.entries(manifest.runtimeIsolation.files)) {
      assert.ok(path.startsWith("src/"));
      assert.match(expectedHash, /^[a-f0-9]{64}$/, `${path}: preservation hash`);
    }
  });
});

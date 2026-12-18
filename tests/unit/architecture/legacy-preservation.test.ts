import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import manifest from "../../../config/rebuild/legacy-preservation.json" with { type: "json" };
import { workflowDestination } from "../../../scripts/architecture/workflow-moves.js";
import { dashboardDestination, entryMoves, systemDestination } from "../../../scripts/architecture/changes.js";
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
  ["src/cli-daemon.ts", "apps/worker/src/main.ts"],
  ["src/cli-helpers.ts", "packages/services/src/cli.ts"],
  ["src/config.ts", "packages/services/src/config.ts"],
  ["src/core/kernel/capture-geometry.ts", "packages/browser/src/capture-geometry.ts"],
  ["src/core/kernel/capture-stitch.ts", "packages/browser/src/capture-stitch.ts"],
  ["src/core/kernel/session.ts", "packages/browser/src/session.ts"],
  ["src/domain/browser-health.ts", "packages/domain/src/browser-health.ts"],
  ["src/domain/hdh/departments.ts", "packages/domain/src/hdh/departments.ts"],
  ["src/domain/identity/ocr-person-name.ts", "packages/domain/src/identity/ocr-person-name.ts"],
  ["src/infra/auth/duo-poll.ts", "packages/browser/src/auth/duo-poll.ts"],
  ["src/infra/auth/duo-webauthn.ts", "packages/browser/src/auth/duo-webauthn.ts"],
  ["src/infra/auth/require-login.ts", "packages/browser/src/auth/require-login.ts"],
  ["src/infra/auth/sso-fields.ts", "packages/browser/src/auth/sso-fields.ts"],
  ["src/infra/auth/voice-cue.ts", "packages/browser/src/auth/voice-cue.ts"],
  ["src/infra/browser/chromium.ts", "packages/browser/src/chromium.ts"],
  ["src/infra/browser/launch.ts", "packages/browser/src/launch.ts"],
  ["src/services/address/census.ts", "packages/services/src/address/census.ts"],
  ["src/services/address/format.ts", "packages/domain/src/address/format.ts"],
  ["src/services/address/index.ts", "packages/services/src/address/index.ts"],
  ["src/services/address/nominatim.ts", "packages/services/src/address/nominatim.ts"],
  ["src/services/address/rate-limit.ts", "packages/services/src/address/rate-limit.ts"],
  ["src/services/address/street.ts", "packages/domain/src/address/street.ts"],
  ["src/services/address/types.ts", "packages/domain/src/address/types.ts"],
  ["src/services/llm/complete.ts", "packages/services/src/llm/complete.ts"],
  ["src/services/llm/index.ts", "packages/services/src/llm/index.ts"],
  ["src/services/llm/normalize-contact.ts", "packages/services/src/llm/normalize-contact.ts"],
  ["src/services/llm/sanity-check.ts", "packages/services/src/llm/sanity-check.ts"],
  ["src/services/llm/selector-suggest.ts", "packages/services/src/llm/selector-suggest.ts"],
  ["src/services/llm/summarize-run.ts", "packages/services/src/llm/summarize-run.ts"],
  ["src/services/llm/text-pool.ts", "packages/services/src/llm/text-pool.ts"],
  ["src/services/llm/triage.ts", "packages/services/src/llm/triage.ts"],
  ["src/services/matching/action-history-file.ts", "packages/services/src/matching/action-history-file.ts"],
  ["src/services/matching/employee-action-history.ts", "packages/services/src/matching/employee-action-history.ts"],
  ["src/services/matching/index.ts", "packages/services/src/matching/index.ts"],
  ["src/services/matching/levenshtein.ts", "packages/domain/src/matching/levenshtein.ts"],
  ["src/services/matching/match.ts", "packages/domain/src/matching/match.ts"],
  ["src/services/matching/roster-loader.ts", "packages/services/src/matching/roster-loader.ts"],
  ["src/services/ocr/approval-signal.ts", "packages/services/src/ocr/approval-signal.ts"],
  ["src/services/ocr/disambiguate.ts", "packages/services/src/ocr/disambiguate.ts"],
  ["src/services/ocr/eid-lookup-results.ts", "packages/services/src/ocr/eid-lookup-results.ts"],
  ["src/services/ocr/env-keys.ts", "packages/services/src/ocr/env-keys.ts"],
  ["src/services/ocr/error-classification.ts", "packages/services/src/ocr/error-classification.ts"],
  ["src/services/ocr/fan-out.ts", "packages/services/src/ocr/fan-out.ts"],
  ["src/services/ocr/forms/shared.ts", "packages/contracts/src/ocr/review.ts"],
  ["src/services/ocr/index.ts", "packages/services/src/ocr/index.ts"],
  ["src/services/ocr/key-status.ts", "packages/services/src/ocr/key-status.ts"],
  ["src/services/ocr/lookup-suggestions.ts", "packages/services/src/ocr/lookup-suggestions.ts"],
  ["src/services/ocr/pdf-pages.ts", "packages/services/src/ocr/pdf-pages.ts"],
  ["src/services/ocr/per-page-pool.ts", "packages/services/src/ocr/per-page-pool.ts"],
  ["src/services/ocr/per-page.ts", "packages/services/src/ocr/per-page.ts"],
  ["src/services/ocr/pipeline.ts", "packages/services/src/ocr/pipeline.ts"],
  ["src/services/ocr/prompts.ts", "packages/services/src/ocr/prompts.ts"],
  ["src/services/ocr/provider-limits.ts", "packages/services/src/ocr/provider-limits.ts"],
  ["src/services/ocr/providers/gemini.ts", "packages/services/src/ocr/providers/gemini.ts"],
  ["src/services/ocr/rate-limit-headers.ts", "packages/services/src/ocr/rate-limit-headers.ts"],
  ["src/services/ocr/records-stats.ts", "packages/services/src/ocr/records-stats.ts"],
  ["src/services/ocr/review-snapshot.ts", "packages/services/src/ocr/review-snapshot.ts"],
  ["src/services/ocr/rotation.ts", "packages/services/src/ocr/rotation.ts"],
  ["src/services/ocr/tracker-data.ts", "packages/services/src/ocr/tracker-data.ts"],
  ["src/services/ocr/types.ts", "packages/services/src/ocr/types.ts"],
  ["src/services/ocr/usage-tracker.ts", "packages/services/src/ocr/usage-tracker.ts"],
  ["src/services/timecard/index.ts", "packages/services/src/timecard/index.ts"],
  ["src/tracker/exports/export-excel.ts", "packages/services/src/workbooks/export-excel.ts"],
  ["src/tracker/exports/i9-check-tracker.ts", "packages/services/src/workbooks/i9-check-tracker.ts"],
  ["src/tracker/exports/spreadsheet.ts", "packages/services/src/workbooks/spreadsheet.ts"],
  ["src/tracker/ocr-prepare-abort.ts", "packages/services/src/ocr/prepare-abort.ts"],
  ["src/tracker/sessions/duo-queue.ts", "packages/browser/src/auth/duo-queue.ts"],
  ["src/utils/account.ts", "packages/platform/src/account.ts"],
  ["src/utils/csv.ts", "packages/services/src/csv.ts"],
  ["src/utils/env.ts", "packages/platform/src/credentials.ts"],
  ["src/utils/screenshot.ts", "packages/browser/src/screenshot.ts"],
  ["src/utils/with-timeout.ts", "packages/platform/src/with-timeout.ts"],
  ["src/utils/zip.ts", "packages/services/src/zip.ts"],
  ["src/workflows/ocr/types.ts", "packages/contracts/src/ocr/form.ts"],
  ["src/control/ops/cancel.ts", "packages/runtime/src/control/cancel.ts"],
  ["src/control/ops/delete.ts", "packages/runtime/src/control/delete.ts"],
  ["src/control/ops/queue.ts", "packages/runtime/src/control/queue.ts"],
  ["src/control/ops/shared.ts", "packages/runtime/src/control/shared.ts"],
  ["src/control/ops/stop-workflow.ts", "packages/runtime/src/control/stop-workflow.ts"],
  ["src/control/ops/supersede.ts", "packages/runtime/src/control/supersede.ts"],
  ["src/control/ops/worker-control.ts", "packages/runtime/src/control/worker-control.ts"],
  ["src/core/cli-adapter.ts", "packages/runtime/src/cli-adapter.ts"],
  ["src/core/control-db.ts", "packages/runtime/src/control-db.ts"],
  ["src/core/control-schema.ts", "packages/runtime/src/control-schema.ts"],
  ["src/core/daemon/auth-timing.ts", "packages/runtime/src/daemon/auth-timing.ts"],
  ["src/core/daemon/client.ts", "packages/runtime/src/daemon/client.ts"],
  ["src/core/daemon/daemon-types.ts", "packages/runtime/src/daemon/daemon-types.ts"],
  ["src/core/daemon/daemon.ts", "packages/runtime/src/daemon/daemon.ts"],
  ["src/core/daemon/enqueue-dispatch.ts", "packages/runtime/src/daemon/enqueue-dispatch.ts"],
  ["src/core/daemon/http.ts", "packages/runtime/src/daemon/http.ts"],
  ["src/core/daemon/idle-wait.ts", "packages/runtime/src/daemon/idle-wait.ts"],
  ["src/core/daemon/in-flight-shutdown.ts", "packages/runtime/src/daemon/in-flight-shutdown.ts"],
  ["src/core/daemon/in-process-control.ts", "packages/runtime/src/daemon/in-process-control.ts"],
  ["src/core/daemon/keepalive.ts", "packages/runtime/src/daemon/keepalive.ts"],
  ["src/core/daemon/queue.ts", "packages/runtime/src/daemon/queue.ts"],
  ["src/core/daemon/registry.ts", "packages/runtime/src/daemon/registry.ts"],
  ["src/core/daemon/shutdown.ts", "packages/runtime/src/daemon/shutdown.ts"],
  ["src/core/daemon/teardown-transition.ts", "packages/domain/src/teardown-transition.ts"],
  ["src/core/daemon/terminalization.ts", "packages/runtime/src/daemon/terminalization.ts"],
  ["src/core/daemon/types.ts", "packages/contracts/src/daemon.ts"],
  ["src/core/daemon/worker-commands.ts", "packages/runtime/src/daemon/worker-commands.ts"],
  ["src/core/daemon/worker-launch.ts", "packages/runtime/src/daemon/worker-launch.ts"],
  ["src/core/daemon/worker-store.ts", "packages/runtime/src/daemon/worker-store.ts"],
  ["src/core/delegate.ts", "packages/runtime/src/delegate.ts"],
  ["src/core/find-input.ts", "packages/runtime/src/find-input.ts"],
  ["src/core/kernel/batch-helpers.ts", "packages/runtime/src/kernel/batch-helpers.ts"],
  ["src/core/kernel/batch-lifecycle.ts", "packages/runtime/src/kernel/batch-lifecycle.ts"],
  ["src/core/kernel/ctx.ts", "packages/runtime/src/kernel/ctx.ts"],
  ["src/core/kernel/handler-runner.ts", "packages/runtime/src/kernel/handler-runner.ts"],
  ["src/core/kernel/idle-refresh-hooks.ts", "packages/runtime/src/kernel/idle-refresh-hooks.ts"],
  ["src/core/kernel/page-proxy.ts", "packages/runtime/src/kernel/page-proxy.ts"],
  ["src/core/kernel/pool-core.ts", "packages/runtime/src/kernel/pool-core.ts"],
  ["src/core/kernel/pool.ts", "packages/runtime/src/kernel/pool.ts"],
  ["src/core/kernel/registry.ts", "packages/runtime/src/kernel/registry.ts"],
  ["src/core/kernel/run-one-item.ts", "packages/runtime/src/kernel/run-one-item.ts"],
  ["src/core/kernel/run-workflow.ts", "packages/runtime/src/kernel/run-workflow.ts"],
  ["src/core/kernel/screenshot.ts", "packages/runtime/src/kernel/screenshot.ts"],
  ["src/core/kernel/session-observer.ts", "packages/runtime/src/kernel/session-observer.ts"],
  ["src/core/kernel/shared-context-pool.ts", "packages/runtime/src/kernel/shared-context-pool.ts"],
  ["src/core/kernel/stepper.ts", "packages/runtime/src/kernel/stepper.ts"],
  ["src/core/kernel/types.ts", "packages/runtime/src/kernel/types.ts"],
  ["src/core/kernel/workflow-tracker-data.ts", "packages/runtime/src/kernel/workflow-tracker-data.ts"],
  ["src/core/kernel/workflow.ts", "packages/runtime/src/kernel/workflow.ts"],
  ["src/core/pending-data.ts", "packages/runtime/src/pending-data.ts"],
  ["src/core/pre-emit-helpers.ts", "packages/runtime/src/pre-emit-helpers.ts"],
  ["src/core/run-registry.ts", "packages/runtime/src/run-registry.ts"],
  ["src/core/task-control.ts", "packages/domain/src/task-control.ts"],
  ["src/core/task-store/child-state.ts", "packages/runtime/src/task-store/child-state.ts"],
  ["src/core/task-store/claim.ts", "packages/runtime/src/task-store/claim.ts"],
  ["src/core/task-store/enqueue.ts", "packages/runtime/src/task-store/enqueue.ts"],
  ["src/core/task-store/index.ts", "packages/runtime/src/task-store/index.ts"],
  ["src/core/task-store/queries.ts", "packages/runtime/src/task-store/queries.ts"],
  ["src/core/task-store/retry.ts", "packages/runtime/src/task-store/retry.ts"],
  ["src/core/task-store/terminal.ts", "packages/runtime/src/task-store/terminal.ts"],
  ["src/core/task-store/types.ts", "packages/runtime/src/task-store/types.ts"],
  ["src/core/worker-browser-mode.ts", "packages/runtime/src/worker-browser-mode.ts"],
  ["src/domain/data-point.ts", "packages/domain/src/data-point.ts"],
  ["src/domain/operator-subject.ts", "packages/domain/src/operator-subject.ts"],
  ["src/tracker/delegation/watch-child-runs.ts", "packages/runtime/src/watch-child-runs.ts"],
  ["src/tracker/sessions/auth-observer.ts", "packages/runtime/src/auth-observer.ts"],
  ["src/tracker/tracked-workflow.ts", "packages/runtime/src/tracked-workflow.ts"],
  ["src/utils/errors.ts", "packages/domain/src/errors.ts"],
  ["src/utils/keyed-mutex.ts", "packages/platform/src/keyed-mutex.ts"],
  ["src/utils/process-table.ts", "packages/platform/src/process-table.ts"],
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
  return relocated.get(original) ?? systemDestination(original) ?? workflowDestination(original) ?? dashboardDestination(original) ?? entryMoves.get(original) ?? original;
}

describe("legacy source and test preservation", () => {
  it("preserves every path in the frozen pre-split baseline inventory", () => {
    assert.match(manifest.baselineCommit, /^[a-f0-9]{40}$/);
    const visible = new Set(gitVisibleFiles(["src", "apps", "packages", "tooling"]));
    const destinations = new Set<string>();
    for (const root of manifest.roots) {
      assert.ok(root.files.length > 0, `${root.root}: non-empty frozen inventory`);
      assert.equal(new Set(root.files).size, root.files.length, `${root.root}: duplicate path`);
      const retired = root.root === "tests" ? manifest.authorizedTestRetirements : manifest.authorizedSourceRetirements;
      assert.equal(new Set(retired).size, retired.length);
      for (const path of retired) assert.ok(root.files.includes(path), path);
      for (const path of root.files) {
        if (retired.includes(path)) {
          assert.equal(existsSync(join(REPO_ROOT, path)), false, "retired path still present: " + path);
          assert.equal(existsSync(join(REPO_ROOT, currentSource(path))), false, currentSource(path));
          continue;
        }
        if (path === "src/tracker/index.ts") {
          assert.equal(existsSync(join(REPO_ROOT, path)), false);
          const workbook = currentSource("src/tracker/exports/spreadsheet.ts");
          assert.ok(visible.has(workbook));
          assert.equal(workbook, "packages/services/src/workbooks/spreadsheet.ts");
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

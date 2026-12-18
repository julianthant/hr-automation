import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { gitVisibleFiles, productionSourceFiles, repoRelative } from "./helpers/guard-files.js";
import { dashboardErrors, runtimeErrors, violation, workspaceErrors, workspaceRegistry } from "../../../scripts/architecture/workspaces.js";

const files = gitVisibleFiles(["apps", "packages"]);
const registry = workspaceRegistry(files);

describe("workspace dependencies", () => {
  it("scans production TypeScript across every workspace and tooling without a root src directory", () => {
    const scanned = new Set(productionSourceFiles().map(repoRelative));
    assert.ok(scanned.has("tooling/selectors/catalog.ts"));
    for (const owner of registry.keys()) {
      const sources = files.filter(file => file.startsWith(owner + "/src/") && /\.tsx?$/.test(file));
      assert.ok(sources.length > 0, owner);
      for (const file of sources) assert.ok(scanned.has(file), file);
    }
  });

  it("checks each migrated app and package without permitting cycles", () => {
    for (const path of ["apps/dashboard", "apps/desktop", "apps/server", "apps/worker", "packages/workflows", "packages/operations", "packages/browser", "packages/systems", "packages/services", "packages/contracts", "packages/domain", "packages/platform", "packages/runtime", "packages/tracker"]) {
      assert.ok(registry.has(path), path);
    }
    assert.deepEqual(gitVisibleFiles(["src"]), []);
    assert.deepEqual(workspaceErrors(files), []);
  });

  it("keeps system adapters above browser sessions and operational services", () => {
    for (const owner of ["browser", "services", "tracker", "platform"]) {
      const file = "packages/" + owner + "/src/index.ts";
      assert.match(violation(file, "@hr-automation/systems/ucpath", registry) ?? "", /system adapters/);
    }
    const driver = "packages/systems/src/auth/login.ts";
    assert.equal(violation(driver, "@hr-automation/browser/auth/duo-poll", registry), undefined);
    assert.match(violation(driver, "../../../../src/workflows/onbase/handler.js", registry) ?? "", /escapes/);
    assert.match(violation(driver, "@hr-automation/runtime/kernel/workflow", registry) ?? "", /workflow execution/);
  });

  it("keeps dashboard and runtime imports separate including types and reachable domain helpers", () => {
    const source = gitVisibleFiles(["tooling/*.ts", "apps/dashboard/src", "apps/server/src/dashboard-runtime.ts", "packages/domain/src", "packages/contracts/src"]);
    assert.ok(source.includes("tooling/selectors/catalog.ts"));
    assert.ok(source.includes("apps/dashboard/src/App.tsx"));
    assert.ok(source.includes("apps/server/src/dashboard-runtime.ts"));
    assert.ok(files.includes("packages/operations/src/run-launch.ts"));
    const modules = source.filter(file => /\.[cm]?[jt]sx?$/.test(file));
    assert.deepEqual(dashboardErrors(new Map(modules.map(file => [file, readFileSync(file, "utf8")])), registry), []);
  });

  it("detects type imports, aliases and indirect backend imports across the browser boundary", () => {
    const errors = dashboardErrors(new Map([
      ["apps/dashboard/src/lib/form.ts", 'import type { Item } from "../../../../packages/workflows/src/sample/schema.js"; import "@hr-automation/domain/errors";'],
      ["packages/domain/src/errors.ts", 'export { run } from "../../runtime/src/daemon.js";'],
      ["src/tracker/dashboard/plan.ts", 'type Options = import("@/lib/form").Options;'],
      ["src/control/plan.ts", 'import("../../apps/dashboard/src/lib/form.js");'],
    ]), registry);
    assert.equal(errors.length, 4, errors.join("\n"));
    for (const file of ["apps/dashboard/src/lib/form.ts", "packages/domain/src/errors.ts", "src/tracker/dashboard/plan.ts", "src/control/plan.ts"]) {
      assert.ok(errors.some(error => error.startsWith(file)), file);
    }
  });

  it("rejects deep imports, cross-app dependencies and browser-incompatible code", () => {
    const from = "apps/worker/src/main.ts";
    const runtime = "packages/runtime/src/kernel/session.ts";
    assert.match(violation(from, "../../../src/core/workflow-loaders.js", registry) ?? "", /escapes/);
    assert.equal(violation(from, "@hr-automation/workflows/catalog", registry), undefined);
    assert.match(violation("packages/workflows/src/catalog.ts", "@hr-automation/operations/dispatch", registry) ?? "", /composition/);
    assert.match(violation("packages/services/src/config.ts", "@hr-automation/workflows/catalog", registry) ?? "", /workflow definitions/);
    assert.match(violation(from, "../../../src/core/daemon/daemon.js", registry) ?? "", /escapes/);
    assert.equal(violation(from, "@hr-automation/runtime/daemon/daemon", registry), undefined);
    assert.match(violation(runtime, "../../../../src/core/kernel/session.js", registry) ?? "", /escapes/);
    assert.match(violation(runtime, "react", registry) ?? "", /concrete adapters/);
    assert.deepEqual(runtimeErrors(runtime, 'import type { Page } from "playwright";'), []);
    assert.equal(runtimeErrors(runtime, 'import { chromium } from "playwright";').length, 1);
    assert.equal(runtimeErrors(runtime, 'import("playwright");').length, 1);
    for (const path of ["../packages/runtime/src/internal.js", "@hr-automation/runtime/internal"]) {
      assert.equal(dashboardErrors(new Map([["src/main.ts", 'import "' + path + '"']]), registry).length, 1);
    }
    assert.match(violation(from, "@hr-automation/desktop", registry) ?? "", /Applications/);
    assert.match(violation(from, "@hr-automation/domain/src/person-match", registry) ?? "", /exported/);
    assert.match(violation(from, "../../desktop/src/main", registry) ?? "", /escapes/);
    assert.match(violation("packages/domain/src/logic.ts", "node:fs", registry) ?? "", /built-in/);
    assert.match(violation(from, "unlisted-package", registry) ?? "", /Declare/);
    const main = "apps/dashboard/src/main.tsx";
    assert.match(violation(main, "node:path", registry) ?? "", /built-in/);
    assert.match(violation(main, "vite", registry) ?? "", /Declare/);
    assert.match(violation(main, "@hr-automation/server", registry) ?? "", /Applications/);
    assert.match(violation(main, "../../../packages/platform/src/private-data.js", registry) ?? "", /escapes/);
    assert.match(violation("apps/dashboard/src/page.tsx", "../../../src/dashboard/App.js", registry) ?? "", /escapes/);
    assert.match(violation("apps/server/src/dashboard.ts", "../../../src/config.js", registry) ?? "", /escapes/);
    for (const path of ["../packages/browser/src/session.js", "@hr-automation/services/ocr/usage-cells"]) {
      assert.equal(dashboardErrors(new Map([["src/main.ts", 'import "' + path + '"']]), registry).length, 1);
    }
    for (const path of ["@hr-automation/workflows/catalog", "@hr-automation/operations/run-launch", "@hr-automation/browser/session", "@hr-automation/services/config", "@hr-automation/systems/auth/login"]) {
      assert.equal(dashboardErrors(new Map([["apps/dashboard/src/entry.ts", 'import type {} from "' + path + '"']]), registry).length, 1);
      assert.match(violation(runtime, path, registry) ?? "", /concrete adapters/);
    }
    assert.match(violation("apps/server/src/dashboard.ts", "../../../src/cli-helpers.js", registry) ?? "", /escapes/);
    assert.match(violation(main, "../../../src/dashboard/App.js", registry) ?? "", /escapes/);
    assert.match(violation("apps/server/src/server.ts", "../../../src/dashboard-runtime.js", registry) ?? "", /escapes/);
    assert.match(violation(main, "@/../../../server/src/server.js", registry) ?? "", /escapes/);
    const route = "apps/server/src/http/routes/ops.ts";
    assert.match(violation(route, "../../../../../src/dashboard-runtime.js", registry) ?? "", /escapes/);
    assert.match(violation("apps/server/src/server.ts", "../../../src/tracker/state/db.js", registry) ?? "", /escapes/);
    assert.match(violation(route, "@hr-automation/runtime/daemon/client", registry) ?? "", /outside HTTP routes/);
    assert.match(violation(route, "@hr-automation/platform/private-data", registry) ?? "", /source CLI only/);
    assert.match(violation(route, "@hr-automation/operations/editor", registry) ?? "", /composition/);
    assert.match(violation("apps/server/src/dashboard-runtime.ts", "@hr-automation/tracker/state/db", registry) ?? "", /outside the HTTP server/);
    assert.match(violation(route, "@hr-automation/tracker/state/db", registry) ?? "", /outside the HTTP server/);
    assert.match(violation(route, "@hr-automation/services/ocr", registry) ?? "", /outside HTTP routes/);
    const tracker = "packages/tracker/src/dashboard/history.ts";
    assert.match(violation(tracker, "../../../../src/core/daemon/registry.js", registry) ?? "", /escapes/);
    for (const module of ["hono", "react", "node:child_process", "playwright"]) {
      assert.match(violation(tracker, module, registry) ?? "", /outside tracker/);
    }
    for (const module of ["node:sqlite", "node:child_process", "worker_threads"]) {
      assert.match(violation(route, module, registry) ?? "", /outside the HTTP server/);
    }
    assert.equal(violation("packages/contracts/src/run-launch.ts", "zod/v4", registry), undefined);
  });
});

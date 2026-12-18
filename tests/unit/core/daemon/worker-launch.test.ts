import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "vitest";
import { resolveWorkerCommand } from "@hr-automation/runtime/daemon/worker-launch";

describe("resolveWorkerCommand", () => {
  it("rejects test fixtures before writing a desktop bundle", (t) => {
    const root = mkdtempSync(join(tmpdir(), "desktop-build-"));
    t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const output = join(root, "forbidden.mjs");
    const script = [
      'import { buildDesktopEntry } from "./tooling/desktop/build.mjs";',
      'await buildDesktopEntry("tests/fixtures/offline-values.ts", process.argv[1]);',
    ].join("\n");
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script, output], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Test fixtures are unavailable to desktop bundles/);
    assert.equal(existsSync(output), false);
  });

  it("rejects relative entry paths into package internals before bundling", (t) => {
    const root = mkdtempSync(join(tmpdir(), "desktop-private-"));
    t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const output = join(root, "forbidden.mjs");
    const script = [
      'import { buildDesktopEntry } from "./tooling/desktop/build.mjs";',
      'await buildDesktopEntry("./packages/services/src/config.ts", process.argv[1]);',
    ].join("\n");
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script, output], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Use a public workspace export/);
    assert.equal(existsSync(output), false);
  });

  it("keeps the source daemon on the local TypeScript runner", () => {
    const launch = resolveWorkerCommand("fixture");
    if (process.platform === "win32") {
      assert.equal(launch.command, process.execPath);
      assert.deepEqual(launch.args, ["--disable-warning=DEP0205", "--import", "tsx", "apps/worker/src/main.ts", "fixture"]);
    } else {
      assert.equal(launch.command, resolve("node_modules/.bin/tsx"));
      assert.deepEqual(launch.args, ["apps/worker/src/main.ts", "fixture"]);
    }
  });

  it("launches a sibling worker outside the checkout and rejects a missing bundle", (t) => {
    const root = mkdtempSync(join(tmpdir(), "worker fixture Ω "));
    t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const desktop = join(root, "dist", "desktop");
    const worker = join(desktop, "worker.mjs");
    const tracker = join(root, "isolated tracker");
    execFileSync(process.execPath, [join(import.meta.dirname, "build-worker.mjs"), desktop]);
    mkdirSync(join(root, "node_modules"));
    for (const pkg of ["zod", "playwright", "pngjs", "jszip", "exceljs", "yaml", "pdf-lib", "papaparse"]) {
      symlinkSync(resolve("node_modules", pkg), join(root, "node_modules", pkg), "junction");
    }
    const launcher = createRequire(import.meta.url)(join(desktop, "launcher.mjs")) as {
      resolveWorkerCommand: typeof resolveWorkerCommand;
    };
    const launch = launcher.resolveWorkerCommand("--validate");
    assert.equal(launch.command, process.execPath);
    assert.deepEqual(launch.args, [worker, "--validate"]);
    const output = execFileSync(launch.command, launch.args, {
      cwd: root,
      env: { HRAUTO_TRACKER_DIR: tracker, HRAUTO_WORKER_BROWSER_MODE: "headless" },
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.match(output, /Validated workflow imports: .*onboarding.*kronos-pay-rule/);
    assert.ok(!existsSync(join(root, ".tracker")));
    assert.ok(!existsSync(join(tracker, "daemons")));

    renameSync(worker, join(root, "worker.mjs"));
    assert.throws(() => launcher.resolveWorkerCommand("fixture"), /Missing desktop worker .*worker\.mjs.*build:desktop-worker/);
  });
});

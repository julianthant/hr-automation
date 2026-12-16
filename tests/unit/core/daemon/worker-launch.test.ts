import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "vitest";
import { resolveWorkerCommand } from "../../../../src/core/daemon/worker-launch.js";

describe("resolveWorkerCommand", () => {
  it("keeps the source daemon on the local TypeScript runner", () => {
    const launch = resolveWorkerCommand("fixture");
    if (process.platform === "win32") {
      assert.equal(launch.command, process.execPath);
      assert.deepEqual(launch.args, ["--disable-warning=DEP0205", "--import", "tsx", "src/cli-daemon.ts", "fixture"]);
    } else {
      assert.equal(launch.command, resolve("node_modules/.bin/tsx"));
      assert.deepEqual(launch.args, ["src/cli-daemon.ts", "fixture"]);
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

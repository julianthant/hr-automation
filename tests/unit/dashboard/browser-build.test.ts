import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "vitest";
import { build, normalizePath } from "vite";

const privateFiles = [
  "packages/platform/src/private-data.ts", "private/values.json?raw", "config/settings.json?url", "tests/fixtures/offline-values.ts",
  "apps/dashboard/.env.local?raw", "packages/domain/src/sample.test.ts", "duo-autopilot/credentials/duo-webauthn.json",
];
const serverFiles = ["src/domain/sample.ts", "tooling/ops/setup.ts", "apps/server/src/cli.ts", "packages/workflows/src/definitions/person-lookup/workflow.ts", "packages/operations/src/run-launch.ts",
  "packages/browser/src/session.ts", "packages/services/src/config.ts", "packages/platform/src/account.ts",
  "apps/server/src/server.ts", "packages/tracker/src/log.ts", "packages/platform/src/paths.ts"];

for (const path of [...privateFiles, ...serverFiles]) {
  test(`the dashboard build rejects ${path} before reading it`, async () => {
    const id = normalizePath(resolve(path));
    let loaded = false;
    const bundle = build({
      configFile: "apps/dashboard/vite.config.ts",
      logLevel: "silent",
      build: { write: false, rolldownOptions: { input: "fixture" } },
      plugins: [{
        name: "synthetic-config",
        resolveId(source) {
          if (source === "fixture") return id;
        },
        load(source) {
          if (source !== id) return;
          loaded = true;
          return 'export default "synthetic-only"';
        },
      }],
    });
    const error = privateFiles.includes(path) ? /Private configuration is unavailable to the dashboard/ :
      /Server modules are unavailable to the dashboard/;
    await assert.rejects(bundle, error);
    assert.equal(loaded, false);
  });
}

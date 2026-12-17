import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "vitest";
import { build, normalizePath } from "vite";

for (const path of [
  "src/private-data.ts", "private/values.json?raw", "config/settings.json?url", "tests/fixtures/offline-values.ts",
  "apps/dashboard/.env.local?raw", "packages/domain/src/sample.test.ts", "duo-autopilot/credentials/duo-webauthn.json",
]) {
  test(`the dashboard build rejects ${path} before reading it`, async () => {
    const id = normalizePath(resolve(path));
    let loaded = false;
    const bundle = build({
      configFile: "vite.dashboard.config.ts",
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
    await assert.rejects(bundle, /Private configuration is unavailable to the dashboard/);
    assert.equal(loaded, false);
  });
}

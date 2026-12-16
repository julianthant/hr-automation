import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { gitVisibleFiles } from "./helpers/guard-files.js";
import { violation, workspaceErrors, workspaceRegistry } from "../../../scripts/architecture/workspaces.js";

const files = gitVisibleFiles(["apps", "packages"]);
const registry = workspaceRegistry(files);

describe("workspace dependencies", () => {
  it("checks each migrated app and package without permitting cycles", () => {
    for (const path of ["apps/desktop", "apps/worker", "packages/contracts", "packages/domain", "packages/platform"]) {
      assert.ok(registry.has(path), path);
    }
    assert.deepEqual(workspaceErrors(files), []);
  });

  it("rejects deep imports, cross-app dependencies and browser-incompatible code", () => {
    const from = "apps/worker/src/main.ts";
    assert.match(violation(from, "@hr-automation/desktop", registry) ?? "", /Applications/);
    assert.match(violation(from, "@hr-automation/domain/src/person-match", registry) ?? "", /exported/);
    assert.match(violation(from, "../../desktop/src/main", registry) ?? "", /escapes/);
    assert.match(violation("packages/domain/src/logic.ts", "node:fs", registry) ?? "", /built-in/);
    assert.match(violation(from, "unlisted-package", registry) ?? "", /Declare/);
    assert.equal(violation("packages/contracts/src/run-launch.ts", "zod/v4", registry), undefined);
  });
});

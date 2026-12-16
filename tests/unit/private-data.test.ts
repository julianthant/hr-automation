import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { MissingPrivateDataError, privateValue } from "../../src/private-data.js";

test("offline lookups use the example and reject unknown labels", () => {
  assert.equal(privateValue("name:01332c876518a793"), "Jane Doe");
  assert.throws(() => privateValue("name:unknown"), MissingPrivateDataError);
  assert.throws(() => privateValue("constructor"), MissingPrivateDataError);
});

test("Node subprocesses inherit the offline examples", () => {
  const script = [
    'import { privateValue } from "./src/private-data.ts";',
    'process.stdout.write(privateValue("name:01332c876518a793"));',
  ].join("\n");
  for (const args of [[], ["--disable-warning=DEP0205", "--import", "tsx"]]) {
    const result = execFileSync(process.execPath, [...args, "--input-type=module", "-e", script], { encoding: "utf8" });
    assert.equal(result, "Jane Doe");
  }
});

test("the production loader fails without a private folder", (t) => {
  const root = mkdtempSync(join(tmpdir(), "private-data-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "hr-automation", type: "module" }));
  copyFileSync("src/private-data.ts", join(root, "private-data.ts"));
  const script = [
    'import assert from "node:assert/strict";',
    'import { privateValue, MissingPrivateDataError } from "./private-data.ts";',
    'assert.throws(() => privateValue("name:01332c876518a793"), MissingPrivateDataError);',
  ].join("\n");
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: root,
    env: { ...process.env, NODE_OPTIONS: "" },
  });
});

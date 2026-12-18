import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "vitest";
import { MissingPrivateDataError, privateValue } from "@hr-automation/platform/private-data";

test("offline lookups use the example and reject unknown labels", () => {
  assert.equal(privateValue("name:01332c876518a793"), "Jane Doe");
  assert.throws(() => privateValue("name:unknown"), MissingPrivateDataError);
  assert.throws(() => privateValue("constructor"), MissingPrivateDataError);
});

test("Node subprocesses inherit the offline examples", () => {
  const script = [
    'import { privateValue } from "@hr-automation/platform/private-data";',
    'process.stdout.write(privateValue("name:01332c876518a793"));',
  ].join("\n");
  for (const args of [[], ["--disable-warning=DEP0205", "--import", "tsx"]]) {
    const result = execFileSync(process.execPath, [...args, "--input-type=module", "-e", script], { encoding: "utf8" });
    assert.equal(result, "Jane Doe");
  }
});

test("the production loader resolves only listed paths and rejects a missing values table", (t) => {
  const root = mkdtempSync(join(tmpdir(), "private-data-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "hr-automation", type: "module" }));
  copyFileSync("packages/platform/src/private-data.ts", join(root, "private-data.ts"));
  const index = join("config", "workflow-design", "data-bank", "index.json");
  const env = { ...process.env, NODE_OPTIONS: "" };
  const missing = [
    'import assert from "node:assert/strict";',
    'import { privateValue, MissingPrivateDataError } from "./private-data.ts";',
    'assert.throws(() => privateValue("unknown"), MissingPrivateDataError);',
  ].join("\n");
  execFileSync(process.execPath, ["--input-type=module", "-e", missing], { cwd: root, env });
  const file = join(root, "private", index);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "{}");
  const script = [
    'import assert from "node:assert/strict";',
    'import { join } from "node:path";',
    'import { privateValue, MissingPrivateDataError, readPrivateIfListed } from "./private-data.ts";',
    'const index = process.argv[1];',
    'assert.equal(readPrivateIfListed(join(process.cwd(), index)), join(process.cwd(), "private", index));',
    'const other = join(process.cwd(), "other.json");',
    'assert.equal(readPrivateIfListed(other), other);',
    'assert.throws(() => privateValue("name:01332c876518a793"), MissingPrivateDataError);',
  ].join("\n");
  execFileSync(process.execPath, ["--input-type=module", "-e", script, index], {
    cwd: root,
    env,
  });
});

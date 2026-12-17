import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test, vi } from "vitest";
import { readOperatorSettingsOverride, writeOperatorSettings } from "../../../src/tracker/settings/store.js";

const { inventory, copyRuntimeFile } = createRequire(import.meta.url)("../../../tooling/desktop/runtime.mjs") as {
  inventory: (folder: string, expected?: string[]) => { manifest: string; bytes: number; count: number };
  copyRuntimeFile: (source: string, folder: string, name: string) => void;
};

function freshFolder() {
  const root = mkdtempSync(join(tmpdir(), "Desktop staging "));
  afterEachCleanup.push(root);
  return root;
}

const afterEachCleanup: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of afterEachCleanup.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("a staged process reads the same settings the dashboard writes beneath the profile", () => {
  const data = freshFolder();
  vi.stubEnv("HRAUTO_DESKTOP_DATA", data);
  assert.equal(readOperatorSettingsOverride(), null);
  writeOperatorSettings(join(data, "profile"), { operator: { timekeeperName: "Synthetic Example" } });
  assert.equal(readOperatorSettingsOverride()?.operator?.timekeeperName, "Synthetic Example");
  assert.equal(existsSync(join(data, "config")), false);
});

test("the manifest counts itself and hashes file contents under relative paths", () => {
  const root = freshFolder();
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist", "worker.mjs"), "abc");
  const result = inventory(root);
  assert.equal(result.count, 2);
  assert.equal(result.manifest, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\t3\tdist/worker.mjs\n");
  assert.equal(result.bytes, 3 + Buffer.byteLength(result.manifest));
});

test("staging refuses missing native binaries and linked module trees", () => {
  const root = freshFolder();
  const missing = join(root, "binding.node");
  assert.throws(() => copyRuntimeFile(missing, root, "binding.node"), /binding\.node.*npm ci/);
  const modules = freshFolder();
  writeFileSync(join(modules, "binding.node"), "synthetic");
  symlinkSync(modules, join(root, "node_modules"), "junction");
  assert.throws(() => inventory(root), /Linked/);
  assert.throws(() => copyRuntimeFile(join(root, "node_modules/binding.node"), root, "binding.node"), /linked/);
  assert.equal(existsSync(missing), false);
});

test("staging requires the complete explicit file set", () => {
  const folder = freshFolder();
  writeFileSync(join(folder, "extra.js"), "synthetic");
  assert.throws(() => inventory(folder, ["node.exe"]), /Unexpected staged file extra\.js/);
  assert.throws(() => inventory(folder, ["extra.js", "node.exe"]), /Missing staged files: node\.exe/);
});

test("empty assets and canaries inside a compiled Windows host are rejected", () => {
  const folder = freshFolder();
  const host = join(folder, "HRAutomation.exe");
  writeFileSync(host, "");
  assert.throws(() => inventory(folder), /Empty runtime file/);
  writeFileSync(host, Buffer.concat([Buffer.from("x"), Buffer.from("HRAUTO_RELEASE_CANARY_HOST", "utf16le")]));
  assert.throws(() => inventory(folder), /Private or test content/);
});

test("private and test material cannot enter the file inventory", () => {
  for (const path of [".env", "installation.txt", "private", "config", "data", "Profile", "tests", "fixtures", "test.spec.js", "settings.json", "duo-autopilot", "worker.env", "profile.xlsx", "state.db"]) {
    const root = freshFolder();
    writeFileSync(join(root, path), "synthetic");
    assert.throws(() => inventory(root), /Forbidden runtime file/);
  }
  const folder = freshFolder();
  for (const marker of [
    "tests/fixtures", "private/values.json", 'UCPATH_PASSWORD="synthetic"', '"GEMINI_API_KEY2":"synthetic"',
    "offline-loader", "email:abcdabcdabcdabcd", "HRAUTO_RELEASE_CANARY_NAME", "test-timekeeper", "UCPATH_PASSWORD=example",
    "C:\\\\Users\\\\Example\\\\Projects", "example@" + "ucsd.edu", "000-00-" + "0000",
  ]) {
    writeFileSync(join(folder, "server.mjs"), marker);
    assert.throws(() => inventory(folder), /Private or test content/);
  }
});

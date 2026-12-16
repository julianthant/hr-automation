import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, vi } from "vitest";
import {
  browserRoot, checkChromiumVersion, checkSessionDirectory, stagedChromium, verifyChromium,
} from "../../../../src/infra/browser/chromium.js";

test("source launches leave Playwright in charge of browser selection", async () => {
  const executablePath = vi.fn(() => "unused");
  assert.deepEqual(await stagedChromium({ executablePath }, "custom dev session"), {});
  assert.equal(executablePath.mock.calls.length, 0);
});

test("successive installations discover one sibling browser directory", () => {
  const parent = resolve("Local Apps");
  assert.equal(browserRoot(join(parent, "Build 1")), join(parent, "HR Automation Browsers"));
  assert.equal(browserRoot(join(parent, "Build 2")), join(parent, "HR Automation Browsers"));
});

test("a Playwright upgrade must agree on the revision and executable version", async t => {
  const root = mkdtempSync(join(tmpdir(), "browser metadata "));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const core = join(root, "node_modules/playwright-core");
  mkdirSync(core, { recursive: true });
  for (const [revision, browserVersion] of [["9999", "149.0.7827.55"], ["1228", "0.0.0.1"]]) {
    const browsers = [{ name: "chromium", revision, browserVersion }];
    writeFileSync(join(core, "browsers.json"), JSON.stringify({ browsers }));
    await assert.rejects(checkChromiumVersion(root), /Restage.*revision 1228/);
  }
});

test("a version marker and executable alone cannot satisfy either browser check", async t => {
  const root = mkdtempSync(join(tmpdir(), "partial browser "));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "149.0.7827.55.manifest"), "marker");
  writeFileSync(join(root, "chrome.exe"), "partial");
  await assert.rejects(verifyChromium(root), /Restore Chromium.*PLAYWRIGHT_BROWSERS_PATH/);
  await assert.rejects(verifyChromium(root, "launch"), /Restore Chromium.*PLAYWRIGHT_BROWSERS_PATH/);
  symlinkSync(root, join(root, "loop"), "junction");
  await assert.rejects(verifyChromium(root), { cause: new Error("Linked or invalid browser asset") });
});

test("staged persistent sessions stay in workflow storage away from the host and WebView2", () => {
  const data = resolve("Temporary data");
  const profile = join(data, "profile");
  const browser = join(data, "browser");
  checkSessionDirectory(data, join(browser, "ukg_session_42"), profile);
  checkSessionDirectory(data, undefined, profile);
  assert.throws(() => checkSessionDirectory(undefined, undefined, profile), /desktop profile/);
  assert.throws(() => checkSessionDirectory(data, undefined, resolve("Program Files")), /desktop profile/);
  for (const path of [browser, join(browser, "webview2/user"), join(browser, "../profile"), resolve("Program Files")]) {
    assert.throws(() => checkSessionDirectory(data, path, profile), /separate from WebView2/);
  }
});

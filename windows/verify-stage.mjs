import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { join, relative, resolve } from "node:path";
import { releaseInventory } from "../tooling/desktop/runtime.mjs";
import { verifyMigration } from "./migration-probe.mjs";
import { browserRoot, chromiumFolder, verifyChromium } from "@hr-automation/browser/chromium";

const source = resolve(process.argv[2] ?? "dist/HR Automation");
const manifest = releaseInventory(source, true).manifest;
assert.ok(readFileSync(join(source, "runtime.tsv"), "utf8") === manifest, "Restage the complete application before verification");
const root = mkdtempSync(join(tmpdir(), "HR relocation "));
const outside = relative(resolve(import.meta.dirname, ".."), root);
assert.ok(outside.startsWith("..") || /^[a-z]:/i.test(outside), "Choose a TEMP directory outside the repository");
const folder = join(root, "Program Files");
const data = join(root, "Worker Data");
const profile = join(data, "profile");
const node = join(folder, "node.exe");
const system = process.env.SystemRoot;
const env = {
  SystemRoot: system, WINDIR: system, PATH: join(system, "System32"),
  TEMP: root, TMP: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
};
assert.ok(!existsSync(join(env.PATH, "node.exe")), "System32 must not provide Node");
cpSync(source, folder, { recursive: true, force: false, errorOnExist: true });
mkdirSync(profile, { recursive: true });
console.log("Isolated verification", root);

function run(executable, args, cwd, overrides = {}) {
  const child = spawnSync(executable, args, {
    cwd, env: { ...env, ...overrides }, windowsHide: true, encoding: "utf8", timeout: 90_000,
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw Error("Verification failed in " + executable + "\n" + child.stderr + "\nCheck logs under " + root);
  return child.stdout;
}

const probe = [
  "const assert = require('node:assert/strict');",
  "assert.equal(process.arch, 'x64');",
  "assert.equal(process.version, require('./versions.json').node);",
  "assert.equal(typeof require('@napi-rs/keyring').Entry, 'function');",
  "assert.equal(typeof require('playwright').chromium.launch, 'function');",
  "assert.equal(typeof require('pdf-to-img').pdf, 'function');",
  "const canvas = require('./node_modules/pdf-to-img/node_modules/@napi-rs/canvas');",
  "assert.ok(canvas.createCanvas(2,2).toBuffer('image/png').length);",
  "assert.ok(Object.keys(require.cache).every(file => file.startsWith(process.cwd() + require('node:path').sep)));",
].join("\n");
run(node, ["--no-global-search-paths", "-e", probe], folder, { DISABLE_SYSTEM_FONTS_LOAD: "1" });
console.log("Local Node, Playwright imports, PDF.js, x64 keyring and canvas loaded");
verifyMigration(root, folder, run);
const worker = run(node, ["--no-global-search-paths", join(folder, "dist/desktop/worker.mjs"), "--validate"], profile, {
  HRAUTO_DESKTOP_DATA: data, HRAUTO_TRACKER_DIR: join(data, "tracker"),
});
assert.deepEqual(worker.match(/Validated workflow imports: ([a-z0-9, -]+)/)?.[1].trim().split(", ").sort(), [
  "comp-update", "crm-doc-download", "emergency-contact", "i9-check", "i9-lookup", "kronos-pay-rule",
  "oath-signature", "oath-upload", "onbase", "onboarding", "person-lookup", "process-eid", "salary-cost-transfer",
  "separations", "work-study",
]);
assert.equal(JSON.parse(readFileSync(join(profile, "profile.json"), "utf8")).version, 1);
assert.ok(!existsSync(join(data, "tracker/daemons")));
console.log(worker.trim());
assert.throws(() => run(node, ["--no-global-search-paths", join(folder, "dist/desktop/worker.mjs"), "--validate"],
  profile, { HRAUTO_DESKTOP_DATA: data, HRAUTO_TRACKER_DIR: join(profile, ".tracker") }), /profile or tracker path is inconsistent/);
const inputsProbe = join(root, "inputs-probe.mjs");
cpSync(join(import.meta.dirname, "inputs-probe.mjs"), inputsProbe);
console.log(run(node, ["--no-global-search-paths", inputsProbe], profile, {
  HRAUTO_DESKTOP_DATA: data, HRAUTO_TRACKER_DIR: join(data, "tracker"),
}).trim());
run(join(folder, "HRAutomation.exe"), ["--verify"], root);
const dirs = readdirSync(root).filter(name => name.startsWith("HR Verify "));
assert.equal(dirs.length, 1, "Expected one fresh WebView2 verification profile");
const home = join(root, dirs[0]);
const log = readFileSync(join(home, "logs/verify.log"), "utf8");
assert.match(log, /^Live after restore/, log);
assert.ok(existsSync(join(home, "browser/WebView2")));
assert.ok(existsSync(join(home, "tracker/state.db")));
assert.equal(JSON.parse(readFileSync(join(home, "profile/profile.json"), "utf8")).version, 1);
const settings = JSON.parse(readFileSync(join(home, "profile/config/settings.json"), "utf8"));
assert.equal(settings.operator.timekeeperName, dirs[0]);
assert.equal(settings.paths.workspaceDir, join(root, "Selected " + dirs[0]));
await checkBrowser();
const result = releaseInventory(folder, true);
assert.ok(result.manifest === manifest, "Program files changed during verification");
assert.ok(readFileSync(join(folder, "runtime.tsv"), "utf8") === manifest, "Manifest changed during verification");
console.log(log, result.count, "files unchanged,", result.bytes, "bytes");

async function moveBrowser(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return renameSync(from, to);
    } catch (error) {
      if (attempt === 20 || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      await delay(250);
    }
  }
}

async function checkBrowser() {
  const input = resolve(process.argv[3] ?? browserRoot(source), chromiumFolder, "chrome-win64");
  const target = join(browserRoot(folder), chromiumFolder, "chrome-win64");
  const script = join(root, "browser-probe.mjs");
  cpSync(join(import.meta.dirname, "browser-probe.mjs"), script);
  function check(mode, override) {
    const exe = join(override ?? browserRoot(folder), chromiumFolder, "chrome-win64/chrome.exe");
    const output = run(node, ["--no-global-search-paths", script, exe, mode], profile, {
      HRAUTO_DESKTOP_DATA: data, HRAUTO_TRACKER_DIR: join(data, "tracker"), HR_AUTOMATION_DUO_EXTENSION: "0",
      ...(override ? { PLAYWRIGHT_BROWSERS_PATH: override } : {}),
    });
    console.log(mode, output.trim());
    assert.ok(!existsSync(join(root, "ms-playwright")));
  }
  assert.ok(!existsSync(browserRoot(folder)));
  check("missing");
  await verifyChromium(input);
  cpSync(input, target, { recursive: true, force: false, errorOnExist: true });
  const metadata = join(folder, "node_modules/playwright-core/browsers.json");
  const saved = readFileSync(metadata);
  try {
    const changed = JSON.parse(saved);
    changed.browsers.find(browser => browser.name === "chromium").revision = "99999";
    writeFileSync(metadata, JSON.stringify(changed));
    check("mismatch");
  } finally {
    writeFileSync(metadata, saved);
  }
  const asset = join(target, "icudtl.dat");
  const held = join(root, "held asset");
  renameSync(asset, held);
  try {
    check("damaged");
  } finally {
    renameSync(held, asset);
  }
  check("ephemeral");
  const custom = join(root, "Shared Chromium");
  await moveBrowser(browserRoot(folder), custom);
  try {
    check("persistent", custom);
  } finally {
    await moveBrowser(custom, browserRoot(folder));
  }
  const { files, bytes } = await verifyChromium(target);
  console.log(files.length, "browser files unchanged,", bytes, "bytes");
}

function checkMissing(path) {
  const before = new Set(readdirSync(root));
  const held = join(root, "held");
  renameSync(join(folder, path), held);
  try {
    const failed = spawnSync(join(folder, "HRAutomation.exe"), ["--verify"], {
      cwd: root, env, windowsHide: true, timeout: 15_000,
    });
    assert.equal(failed.status, 1);
    const missing = readdirSync(root).find(name => name.startsWith("HR Verify ") && !before.has(name));
    assert.ok(missing);
    const error = readFileSync(join(root, missing, "logs/app-error.log"), "utf8");
    assert.ok(error.includes(path + ". Restore"), error);
    console.log("Missing dependency refused before startup:", path);
  } finally {
    renameSync(held, join(folder, path));
  }
}

function checkReleaseInputs() {
  const mobile = join(folder, "packages/operations/src/capture/mobile.html");
  const original = readFileSync(mobile);
  const held = join(root, "held mobile");
  renameSync(mobile, held);
  try {
    assert.throws(() => releaseInventory(folder, true), /Missing staged files: packages\/operations\/src\/capture\/mobile.html/);
  } finally {
    renameSync(held, mobile);
  }
  try {
    writeFileSync(mobile, "HRAUTO_RELEASE_CANARY_MOBILE");
    assert.throws(() => releaseInventory(folder, true), /Private or test content/);
  } finally {
    writeFileSync(mobile, original);
  }
  assert.ok(releaseInventory(folder, true).manifest === manifest);
  console.log("Missing Capture asset and embedded canary refused independently of the manifest");
}

checkReleaseInputs();
checkMissing("node.exe");
checkMissing("dist/desktop/worker.mjs");
checkMissing("Microsoft.Web.WebView2.WinForms.dll");
checkMissing("node_modules/@napi-rs/keyring-win32-x64-msvc/keyring.win32-x64-msvc.node");

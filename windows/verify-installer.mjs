import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync,
  symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { releaseInventory } from "../tooling/desktop/runtime.mjs";
import { browserRoot, chromiumFolder, verifyChromium } from "../src/infra/browser/chromium.ts";
import { buildInstaller } from "./build-installer.mjs";

const source = resolve(process.argv[2] ?? "dist/HR Automation");
const browsers = resolve(process.argv[3] ?? browserRoot(source));
const home = mkdtempSync(join(tmpdir(), "HR fixture café "));
const local = join(home, "Local");
const incoming = join(home, "Incoming");
const root = join(local, "Programs/HR Automation");
const manager = join(root, "HR Automation.exe");
const registration = join(home, "HKCU.txt");
const desktop = join(home, "Desktop");
const shortcut = join(incoming, "HR Automation (2).lnk");
const data = join(local, "HR Automation");
const env = {
  SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot, PATH: join(process.env.SystemRoot, "System32"),
  USERPROFILE: home, LOCALAPPDATA: local, APPDATA: home, TEMP: home, TMP: home,
};
console.log("Isolated lifecycle", home);
for (const dir of [local, incoming, desktop]) mkdirSync(dir);
writeFileSync(join(home, "synthetic"), "");
const sentinels = [
  join(incoming, "HR Automation.lnk"), join(data, "profile/config/settings.json"), join(data, "tracker/state.db"),
  join(data, "browser/WebView2/session"), join(data, "browser/workflow/session"), join(data, "workspace/Inputs/roster"),
  join(data, "workspace/Outputs/report"), join(home, "Personal files/keep"), join(home, "Fake vault"),
];
function preserve(file) {
  mkdirSync(resolve(file, ".."), { recursive: true });
  writeFileSync(file, "preserve", { flag: "wx" });
}
sentinels.forEach(preserve);

function run(exe, args = [], status = 0, extra = {}, cwd = home) {
  const child = spawnSync(exe, args, { cwd, env: { ...env, ...extra }, windowsHide: true, encoding: "utf8", timeout: 240000 });
  if (child.error) throw child.error;
  assert.equal(child.status, status, exe + " " + args.join(" ") + "\n" + child.stdout + child.stderr);
  return child.stdout;
}

function active() {
  const lines = readFileSync(join(root, "install.state"), "utf8").split("\n");
  assert.equal(lines[2], "ready");
  const [group, app] = lines[6].split(" ");
  return join(root, "set-" + group, "app-" + app);
}

function intact() {
  for (const file of sentinels) assert.equal(readFileSync(file, "utf8"), "preserve", file);
  assert.deepEqual(readdirSync(desktop), []);
}

async function installedProbes(app) {
  assert.equal(releaseInventory(app, true).manifest, readFileSync(join(app, "runtime.tsv"), "utf8"));
  const node = join(app, "node.exe");
  const testData = join(home, "Probe");
  const profile = join(testData, "profile");
  mkdirSync(profile, { recursive: true });
  const variables = { HRAUTO_DESKTOP_DATA: testData, HRAUTO_TRACKER_DIR: join(testData, "tracker"), HR_AUTOMATION_DUO_EXTENSION: "0" };
  const worker = run(node, ["--no-global-search-paths", join(app, "dist/desktop/worker.mjs"), "--validate"], 0, variables, profile);
  assert.match(worker, /Validated workflow imports/);
  const browser = join(browserRoot(app), chromiumFolder, "chrome-win64");
  await verifyChromium(browser);
  const probe = join(home, "browser-probe.mjs");
  cpSync(join(import.meta.dirname, "browser-probe.mjs"), probe);
  assert.match(run(node, ["--no-global-search-paths", probe, join(browser, "chrome.exe"), "persistent"], 0, variables, profile),
    /Offline interaction and shutdown passed/);
  run(manager);
  const verify = readdirSync(home).find(name => name.startsWith("HR Verify "));
  assert.match(readFileSync(join(home, verify, "logs/verify.log"), "utf8"), /^Live after restore/);
  console.log("Installed launcher, WebView2, loopback server, worker imports and offline Chromium passed");
}

function preflight(setup) {
  for (const [marker, message] of [["missing-framework", /Framework 4.8/], ["missing-webview", /WebView2/]]) {
    writeFileSync(join(home, marker), "");
    assert.match(run(setup, [], 1), message);
    unlinkSync(join(home, marker));
  }
  writeFileSync(registration, "another product");
  assert.match(run(setup, [], 1), /registration/);
  assert.equal(readFileSync(registration, "utf8"), "another product");
  unlinkSync(registration);
  const invalid = join(home, "Corrupt.exe");
  const copy = readFileSync(setup);
  copy[Math.floor(copy.length / 2)] ^= 1;
  writeFileSync(invalid, copy);
  assert.match(run(invalid, [], 1), /Invalid setup/);
  assert.equal(existsSync(root), false);
  const other = join(home, "Personal files");
  symlinkSync(other, join(local, "Programs"), "junction");
  assert.match(run(setup, [], 1), /without links/);
  assert.deepEqual(readdirSync(other), ["keep"]);
  renameSync(join(local, "Programs"), join(home, "held junction"));
  mkdirSync(root, { recursive: true });
  preserve(join(root, "user.txt"));
  assert.match(run(setup, [], 1), /Unrecognized/);
  assert.equal(readFileSync(join(root, "user.txt"), "utf8"), "preserve");
  renameSync(root, join(home, "prior folder"));
  intact();
  console.log("Missing prerequisites, collision, invalid package and linked Programs refused");
}

async function busy(app) {
  const worker = spawn(join(app, "node.exe"), ["-e", "process.stdout.write('ready');process.stdin.resume()"],
    { cwd: home, env, windowsHide: true });
  try {
    await once(worker.stdout, "data");
    assert.match(run(manager, ["--rollback"], 1), /Finish active work/);
    assert.equal(worker.exitCode, null);
  } finally {
    worker.stdin.end();
    await once(worker, "exit");
  }
}

const setup = await buildInstaller(source, browsers, join(home, "Initial"), true);
preflight(setup);
run(setup, [], 37, { BREAK_AT: "integrated" });
assert.match(run(manager, [], 1), /No active installation/);
run(setup);
assert.match(readFileSync(registration, "utf8"), /--uninstall/);
assert.ok(existsSync(shortcut));
const first = active();
await installedProbes(first);
await busy(first);
intact();

const copy = join(home, "New stage");
cpSync(source, copy, { recursive: true, force: false, errorOnExist: true });
appendFileSync(join(copy, "NOTICE.txt"), "\n");
await assert.rejects(buildInstaller(copy, browsers, join(home, "Refused"), true), /Invalid runtime.tsv/);
writeFileSync(join(copy, "runtime.tsv"), releaseInventory(copy, true).manifest);
const update = await buildInstaller(copy, browsers, join(home, "Update"), true);
const exe = join(browserRoot(first), chromiumFolder, "chrome-win64/chrome.exe");
const before = statSync(exe).ino;
run(update, [], 37, { BREAK_AT: "prepared" });
assert.equal(active(), first);
const pending = readFileSync(join(root, "install.state"), "utf8").split("\n").find(line => line.startsWith("pending "));
assert.ok(pending);
run(update);
const second = active();
assert.equal(second, join(root, "set-" + pending.split(" ")[1], "app-" + pending.split(" ")[2]));
assert.notEqual(second, first);
assert.equal(browserRoot(second), browserRoot(first));
assert.equal(statSync(exe).ino, before);
assert.equal(readFileSync(join(second, "NOTICE.txt"), "utf8"), readFileSync(join(copy, "NOTICE.txt"), "utf8"));
run(manager, ["--rollback"]);
assert.equal(active(), first);
run(manager, ["--rollback"]);
assert.equal(active(), second);
writeFileSync(join(second, "NOTICE.txt"), "preserve");
sentinels.push(join(second, "NOTICE.txt"));
unlinkSync(shortcut);
run(update);
assert.notEqual(active(), second);
assert.ok(existsSync(shortcut));
assert.equal(releaseInventory(active(), true).manifest, readFileSync(join(copy, "runtime.tsv"), "utf8"));
run(manager, ["--rollback"]);
assert.equal(active(), first);
console.log("Busy worker, interrupted upgrade, browser reuse, rollback and repair passed");

const personal = join(first, "Additional/notes.txt");
preserve(personal);
sentinels.push(personal);
const moved = join(home, "held host");
renameSync(join(first, "dist"), moved);
symlinkSync(moved, join(first, "dist"), "junction");
assert.match(run(update, ["--uninstall"], 1), /without links/);
assert.ok(existsSync(join(moved, "desktop/server.mjs")));
renameSync(join(first, "dist"), join(home, "held app junction"));
renameSync(moved, join(first, "dist"));
run(update, ["--uninstall"], 37, { BREAK_AT: "removed" });
run(update, ["--uninstall"]);
for (const file of [manager, registration, shortcut, exe, join(first, "node.exe")]) assert.ok(!existsSync(file), file);
intact();
run(setup);
assert.ok(existsSync(manager) && existsSync(registration) && existsSync(shortcut));
assert.equal(releaseInventory(active(), true).manifest, readFileSync(join(source, "runtime.tsv"), "utf8"));
writeFileSync(shortcut, "preserve");
sentinels.push(shortcut);
run(setup, ["--uninstall"]);
intact();
console.log("Uninstall interruption, reinstallation, retained data, prior and changed shortcuts and unowned files passed");

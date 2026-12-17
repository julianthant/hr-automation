import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test, type TestContext } from "vitest";
import { changeWorkspace, packagedFiles, verifyWorkspace } from "@hr-automation/tracker/desktop/workspace";
import { saveOutput } from "@hr-automation/platform/output";
import { saveRoster } from "../../../src/workflows/sharepoint-download/download.js";
import { zipFolderInto } from "@hr-automation/services/zip";
import JSZip from "jszip";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "hr-workspace-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const data = join(root, "HR Automation");
  const program = join(root, "Program");
  const path = join(root, "Local · 夏");
  for (const dir of [data, program, path]) mkdirSync(dir);
  return { data, program, path, root };
}

test("first launch is lazy and separates operator files from application state", t => {
  const location = fixture(t);
  const { data } = location;
  const root = join(data, "workspace");
  const paths = packagedFiles(location);
  assert.equal(verifyWorkspace(location), root);
  assert.equal(paths.dataRostersDir, join(root, "Inputs", "Rosters"));
  assert.equal(paths.dataDocumentsDir, join(root, "Inputs", "Documents"));
  assert.equal(paths.onboardingDocsDir, join(root, "Outputs", "CRM Documents"));
  assert.equal(paths.downloadsDir, join(root, "Outputs", "Downloads"));
  assert.equal(paths.i9CheckTrackerPath, join(root, "Outputs", "Reports", "i9-check-tracker.xlsx"));
  assert.equal(paths.trackerDir, join(data, "tracker"));
  assert.deepEqual(readdirSync(data), []);
});

test("validates the selected folder without creating optional subdirectories or moving prior work", t => {
  const location = fixture(t);
  const original = packagedFiles(location);
  mkdirSync(original.reportsDir, { recursive: true });
  writeFileSync(original.i9CheckTrackerPath, "authoritative");
  const saved = changeWorkspace(location, {}, location.path);
  const future = packagedFiles(location, saved);
  assert.equal(future.reportsDir, join(location.path, "Outputs", "Reports"));
  assert.equal(readFileSync(original.i9CheckTrackerPath, "utf8"), "authoritative");
  assert.equal(future.i9CheckTrackerPath, original.i9CheckTrackerPath);
  assert.deepEqual(readdirSync(location.path), []);
});

test("keeps the earlier staged workbook, explicit references and deployment precedence", t => {
  const location = fixture(t);
  const legacy = join(location.data, "data", "reports");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, "i9-check-tracker.xlsx"), "legacy");
  assert.equal(packagedFiles(location).i9CheckTrackerPath, join(legacy, "i9-check-tracker.xlsx"));
  const paths = {
    reportsDir: join(location.root, "reports"), downloadsDir: join(location.root, "downloads"),
    onboardingDocsDir: join(location.root, "docs"), i9CheckTrackerPath: join(location.root, "reference.xlsx"),
    i9ActionHistoryPath: join(location.root, "history.xlsx"), electionsCsv: join(location.root, "input.csv"),
  };
  const selected = changeWorkspace(location, paths, location.path);
  assert.deepEqual(selected, { ...paths, workspaceDir: location.path });
  const active = packagedFiles(location, selected);
  assert.equal(active.i9CheckTrackerPath, paths.i9CheckTrackerPath);
  assert.equal(active.onboardingDocsDir, paths.onboardingDocsDir);
  assert.equal(active.downloadsDir, paths.downloadsDir);
  assert.equal(packagedFiles(location, selected, "deployment.xlsx").i9CheckTrackerPath, "deployment.xlsx");
});

test("rejects missing, linked, private, network and colliding locations before publishing a choice", t => {
  const location = fixture(t);
  const { data, path, program, root } = location;
  const prior = { workspaceDir: path };
  for (const bad of [data, root, program, "relative", "//invalid.invalid/share", join(root, "missing")]) {
    assert.throws(() => changeWorkspace(location, prior, bad), /writable local workspace/);
  }
  for (const dir of ["profile", "tracker", "logs", "browser", "cache"]) {
    mkdirSync(join(data, dir));
    assert.throws(() => changeWorkspace(location, prior, join(data, dir)));
  }
  const collision = join(root, "collision");
  mkdirSync(collision);
  writeFileSync(join(collision, "Outputs"), "untouched");
  assert.throws(() => changeWorkspace(location, prior, collision));
  assert.equal(readFileSync(join(collision, "Outputs"), "utf8"), "untouched");
  symlinkSync(program, join(collision, "Inputs"), "junction");
  assert.throws(() => changeWorkspace(location, prior, join(collision, "Inputs")));
  assert.equal(verifyWorkspace(location, prior), path);
  assert.deepEqual(readdirSync(program), []);
});

test("publishes completed downloads without replacing a namesake or a cancelled roster", async t => {
  const { path } = fixture(t);
  const target = join(path, "sample.csv");
  saveOutput(target, "keep");
  assert.throws(() => saveOutput(target, "replace"));
  const download = { saveAs: async (file: string) => { writeFileSync(file, "copy"); } };
  const copy = await saveRoster(download, path, "sample.csv");
  assert.equal(readFileSync(copy, "utf8"), "copy");
  await assert.rejects(saveRoster(download, path, "../escape.csv"));
  const controller = new AbortController();
  await assert.rejects(saveRoster({ saveAs: async file => {
    await download.saveAs(file);
    controller.abort();
  } }, path, "cancel.csv", controller.signal));
  assert.equal(readFileSync(target, "utf8"), "keep");
  assert.deepEqual(readdirSync(path).sort(), ["sample (2).csv", "sample.csv"]);
});

test("only distinct people from the same CRM batch append to the same zip", async t => {
  const { path, root } = fixture(t);
  const archive = join(root, "Batch.zip");
  writeFileSync(join(path, "Offer.pdf"), "synthetic");
  const add = (name: string, batch?: string) => zipFolderInto(archive, path, { crm: { name, batch } });
  await add("Sample, Alex EID", "one");
  await add("Example, Jo EID", "one");
  const bytes = readFileSync(archive);
  const zip = await JSZip.loadAsync(bytes);
  assert.equal(await zip.file("Sample, Alex EID/Offer.pdf")?.async("string"), "synthetic");
  assert.equal(await zip.file("Example, Jo EID/Offer.pdf")?.async("string"), "synthetic");
  await assert.rejects(add("Sample, Alex EID", "one"));
  await assert.rejects(add("Other, Lee EID", "two"));
  await assert.rejects(add("Other, Lee EID"));
  assert.deepEqual(readFileSync(archive), bytes);
});

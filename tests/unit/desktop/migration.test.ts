import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "vitest";
import { closeStateDb, openStateDb } from "@hr-automation/tracker/state/db";
import { preview } from "../../../apps/desktop/src/migration/legacy.js";
import { initializeProfile } from "@hr-automation/platform/profile";
import { applyMigration, rollback } from "../../../apps/desktop/src/migration/migration.js";

const roots: string[] = [];
const empty = Buffer.alloc(0);
const canary = "HRAUTO_RELEASE_CANARY_EXCLUDED";
const runId = "82c336d4-c7ab-410d-ae18-59385b448223";
const row = {
  workflow: "example", timestamp: "2026-01-10T10:30:00Z", id: "fixture", runId, status: "done", input: { key: canary },
};

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "migration Ω "));
  roots.push(home);
  const source = join(home, "旧 folder");
  const program = join(home, "Program");
  const data = join(home, "Desktop Data");
  const tracker = join(source, ".tracker");
  const settings = join(source, "config/settings.json");
  const rows = join(tracker, "rows/example-2026-01-10.jsonl");
  for (const dir of ["config", ".tracker/rows", ".tracker/daemons", "data/rosters", "data/reports"]) {
    mkdirSync(join(source, dir), { recursive: true });
  }
  writeFileSync(settings, "{}");
  writeFileSync(rows, JSON.stringify(row) + "\n");
  return { source, program, data, home, tracker, settings, rows };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function snapshot(root: string) {
  return readdirSync(root, { recursive: true, encoding: "utf8" }).sort().map(name => {
    const path = join(root, name);
    const stat = statSync(path);
    return [name, stat.mtimeMs, stat.isDirectory() ? null : readFileSync(path)];
  });
}

function recovery(home: string) {
  const name = readdirSync(home).find(path => path.startsWith("Desktop Data Migration "));
  assert.ok(name);
  return join(home, name);
}

test("initialization versions clean and existing profiles without importing or repairing preferences", () => {
  const { data } = fixture();
  const profile = join(data, "profile");
  initializeProfile(profile);
  assert.deepEqual(readdirSync(profile), ["profile.json"]);
  const marker = join(profile, "profile.json");
  assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), { version: 1 });
  mkdirSync(join(profile, "config"));
  const settings = join(profile, "config/settings.json");
  writeFileSync(settings, "{");
  initializeProfile(profile);
  assert.equal(readFileSync(settings, "utf8"), "{");
  for (const value of ['{"version":2}', "{"]) {
    writeFileSync(marker, value);
    assert.throws(() => initializeProfile(profile), /profile/);
    assert.equal(readFileSync(marker, "utf8"), value);
  }
});

test("offline preview and migration retain workbook, outputs and references but exclude live or private material", () => {
  const f = fixture();
  const workbook = join(f.source, "data/reports/i9-check-tracker.xlsx");
  for (const file of [workbook, f.source + "/.env", f.source + "/data/rosters/action.xlsx", f.source + "/votes.csv"]) {
    writeFileSync(file, canary);
  }
  for (const name of ["private", "Profile", ".auth", ".tracker/pdf-cache", ".tracker/logs"]) {
    mkdirSync(join(f.source, name));
    writeFileSync(join(f.source, name, "example"), canary);
  }
  writeFileSync(f.settings, JSON.stringify({
    operator: { timekeeperName: "Example" }, paths: { i9ActionHistoryPath: "action.xlsx", electionsCsv: "votes.csv", downloadsDir: "out" },
    features: { duoWebAuthn: true }, urls: { i9: "https://example.invalid/" + canary }, display: { screenWidth: 1700 },
  }));
  const before = snapshot(f.home);
  const { token, report } = preview(f, empty);
  assert.deepEqual(snapshot(f.home), before);
  assert.equal(report.browsers, true);
  assert.equal(report.rosters, 1);
  assert.equal(report.workbook, true);
  assert.equal(report.outputs, 1);
  const originals = snapshot(f.source);
  applyMigration(f, empty, token, () => undefined);
  assert.deepEqual(snapshot(f.source), originals);
  assert.deepEqual(JSON.parse(readFileSync(join(f.data, "profile/config/settings.json"), "utf8")), {
    operator: { timekeeperName: "Example" }, display: { screenWidth: 1700 },
    paths: {
      i9ActionHistoryPath: join(f.source, "data/rosters/action.xlsx"), electionsCsv: join(f.source, "votes.csv"),
      downloadsDir: join(f.source, "out"), i9CheckTrackerPath: workbook,
    },
  });
  assert.deepEqual(readdirSync(join(f.data, "tracker")), ["legacy"]);
  for (const root of [f.data, recovery(f.home)]) {
    for (const [, , bytes] of snapshot(root)) assert.ok(!bytes?.toString().includes(canary));
  }
  assert.throws(() => applyMigration(f, empty, token, () => undefined), /already exists/);
  assert.throws(() => rollback(f.data, f.program, "incorrect"));
  rollback(f.data, f.program, token);
  assert.ok(readdirSync(recovery(f.home)).includes("withdrawn"));
  assert.deepEqual(snapshot(f.source), originals);
  assert.ok(!readdirSync(f.home).includes("Desktop Data"));
});

test("interruption leaves a verified backup and no visible partial profile, allowing fresh explicit retry", () => {
  const f = fixture();
  const { token } = preview(f, empty);
  assert.throws(() => applyMigration(f, empty, token, () => { throw Error("interrupted"); }), /interrupted/);
  const first = recovery(f.home);
  assert.ok(readdirSync(first).includes("backup"));
  assert.ok(!readdirSync(f.home).includes("Desktop Data"));
  const old = snapshot(first);
  applyMigration(f, empty, token, () => undefined);
  assert.deepEqual(snapshot(first), old);
  writeFileSync(join(f.data, "profile/config/settings.json"), "{}");
  assert.throws(() => rollback(f.data, f.program, token), /changed/);
});

test("a corrupted backup, changing source or a destination created during migration stops publication", () => {
  for (const reason of ["backup", "settings", "collision"]) {
    const f = fixture();
    const { token } = preview(f, empty);
    assert.throws(() => applyMigration(f, empty, token, () => {
      if (reason === "collision") mkdirSync(f.data);
      if (reason === "settings") writeFileSync(f.settings, '{"concurrency":{"defaultWorkers":2}}');
      if (reason === "backup") writeFileSync(join(recovery(f.home), "backup/tracker/legacy/history.jsonl"), "bad");
    }), /changed|already exists/);
    if (reason === "collision") assert.deepEqual(readdirSync(f.data), []);
    else assert.ok(!readdirSync(f.home).includes("Desktop Data"));
  }
});

test("bad settings, relative traversal, collisions, redirected links and incomplete history fail closed", () => {
  const f = fixture();
  for (const value of ["{", '{"password":"bad"}', '{"paths":{"reportsDir":"../escape"}}',
    '{"paths":{"downloadsDir":"NUL"}}', '{"paths":{"reportsDir":"a:redirect"}}',
    JSON.stringify({ paths: { reportsDir: f.data } })]) {
    writeFileSync(f.settings, value);
    assert.throws(() => preview(f, empty));
  }
  writeFileSync(f.settings, "{}");
  for (const data of [f.source, f.home, join(f.source, "nested"), f.program]) {
    assert.throws(() => preview({ ...f, data }, empty));
  }
  const alias = join(f.home, "alias");
  symlinkSync(f.source, alias, "junction");
  assert.throws(() => preview({ ...f, source: alias }, empty));
  for (const value of ["{", JSON.stringify({ ...row, status: "running" })]) {
    writeFileSync(f.rows, value);
    assert.throws(() => preview(f, empty));
  }
  linkSync(f.settings, join(f.home, "linked"));
  assert.throws(() => preview(f, empty), /links/);
});

test("tracker locks and SQLite recovery files block migration without source writes", () => {
  for (const name of ["state.db-wal", "state.db-shm", "state.db-journal", "daemons/job.lock.json", "rows/file.append.lock"]) {
    const f = fixture();
    writeFileSync(join(f.tracker, name), canary);
    const before = snapshot(f.home);
    assert.throws(() => preview(f, empty), /active/);
    assert.deepEqual(snapshot(f.home), before);
  }
});

test("closed SQLite history and JSONL yield inert summaries, excluding tombstones, inputs and live control state", () => {
  const f = fixture();
  const db = openStateDb(f.tracker);
  db.prepare("INSERT INTO tasks (id,workflow,item_id,run_id,control_state,created_at,updated_at,input_json) VALUES (?,?,?,?,?,?,?,?)")
    .run("t", "example", "fixture", "second", "done", row.timestamp, row.timestamp, canary);
  closeStateDb(f.tracker);
  const image = readFileSync(join(f.tracker, "state.db"));
  const before = snapshot(f.home);
  const plan = preview(f, image);
  assert.equal(plan.report.runs, 2);
  assert.ok(plan.content.history.includes(runId));
  assert.ok(!plan.content.history.includes(canary));
  assert.throws(() => preview(f, image.subarray(0, 100)));
  assert.deepEqual(snapshot(f.home), before);
  mkdirSync(join(f.tracker, "deletions"));
  writeFileSync(join(f.tracker, "deletions/2026-01-10.jsonl"), JSON.stringify({
    deletionId: "d", deletedAt: row.timestamp, reason: "hidden",
    targets: [{ workflow: "example", trackerDate: "2026-01-10", itemId: row.id, runId }],
  }));
  assert.equal(preview(f, image).report.runs, 1);
  openStateDb(f.tracker).exec("UPDATE tasks SET control_state='queued'");
  closeStateDb(f.tracker);
  assert.throws(() => preview(f, readFileSync(join(f.tracker, "state.db"))), /active/);
});

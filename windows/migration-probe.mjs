import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openStateDb, closeStateDb } from "@hr-automation/tracker/state/db";

export function verifyMigration(root, folder, run) {
  const home = join(root, "Migration Ω");
  const source = join(home, "旧 App");
  const tracker = join(source, ".tracker");
  const data = join(home, "HR Automation");
  const profile = join(data, "profile");
  const exe = join(folder, "Migrate.exe");
  const marker = "HRAUTO_RELEASE_CANARY_MIGRATION";
  mkdirSync(join(source, "config"), { recursive: true });
  mkdirSync(join(home, "ukg_session_sep_pid1234"));
  writeFileSync(join(source, ".env"), marker);
  writeFileSync(join(source, "config/settings.json"), JSON.stringify({
    display: { screenWidth: 1500 }, urls: { i9: "https://example.invalid/" + marker },
    operator: { timekeeperName: "Synthetic Operator" }, paths: { i9CheckTrackerPath: "prior tracker.xlsx" },
  }));
  const workbook = join(source, "prior tracker.xlsx");
  writeFileSync(workbook, marker);
  const db = openStateDb(tracker);
  const args = ["--isolated", "preview", source];
  try {
    db.prepare("INSERT INTO tasks(id,workflow,item_id,run_id,control_state,created_at,updated_at,data_json) VALUES(?,?,?,?,?,?,?,?)")
      .run("one", "example", marker, "finished", "done", "2026-04-10", "2026-04-10", marker);
    assert.throws(() => run(exe, args, home), /database locks/);
  } finally {
    closeStateDb(tracker);
  }
  const original = readFileSync(join(tracker, "state.db"));
  const preview = run(exe, args, home);
  assert.match(preview, /Offline terminal runs: 1/);
  assert.match(preview, /Browser profiles detected: true/);
  assert.ok(!preview.includes(marker) && !preview.includes(source) && !preview.includes("Synthetic Operator"));
  assert.deepEqual(readdirSync(home).sort(), ["ukg_session_sep_pid1234", "旧 App"]);
  const token = preview.match(/Confirmation token: ([a-f0-9]{64})/)[1];
  const apply = ["--isolated", "apply", source, token];
  assert.match(run(exe, apply, home), /Backup verified/);
  assert.throws(() => run(exe, apply, home), /already exists/);
  assert.deepEqual(readdirSync(join(data, "tracker")), ["legacy"]);
  assert.ok(!readFileSync(join(data, "tracker/legacy/history.jsonl"), "utf8").includes(marker));
  assert.equal(JSON.parse(readFileSync(join(profile, "profile.json"), "utf8")).version, 1);
  assert.match(run(exe, ["--isolated", "rollback", token], home), /withdrawn/);
  assert.ok(!existsSync(data));
  run(exe, apply, home);
  checkWorker(folder, data, profile, workbook, run);
  assert.equal(readFileSync(workbook, "utf8"), marker);
  assert.deepEqual(readFileSync(join(tracker, "state.db")), original);
  assert.deepEqual(readdirSync(tracker), ["state.db"]);
  console.log("Verified packaged offline migration, database lock, preview, rollback and worker settings");
}

function checkWorker(folder, data, profile, workbook, run) {
  const probe = [
    "import assert from 'node:assert/strict';",
    "import { pathToFileURL } from 'node:url';",
    "const worker = await import(pathToFileURL(process.argv[1]));",
    "assert.equal(worker.getTimekeeperName(), 'Synthetic Operator');",
    "assert.equal(worker.PATHS.i9CheckTrackerPath, process.argv[2]);",
  ].join("\n");
  const env = { HRAUTO_DESKTOP_DATA: data, HRAUTO_TRACKER_DIR: join(data, "tracker"), TIMEKEEPER_NAME: "Fallback" };
  const args = ["--no-global-search-paths", "--input-type=module", "-e", probe, join(folder, "dist/desktop/worker.mjs")];
  const node = join(folder, "node.exe");
  run(node, [...args, workbook], profile, env);
  const alternate = join(data, "deployment.xlsx");
  run(node, [...args, alternate], profile, { ...env, I9_CHECK_TRACKER_PATH: alternate });
}

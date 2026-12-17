import assert from "node:assert/strict";
import { once } from "node:events";
import { createHmac, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const program = dirname(process.execPath);
const entry = name => pathToFileURL(join(program, "dist/desktop", name + ".mjs"));
const data = process.env.HRAUTO_DESKTOP_DATA;
const tracker = join(data, "tracker");
assert.equal(process.cwd(), join(data, "profile"));
assert.equal(process.env.HRAUTO_TRACKER_DIR, tracker);
for (const name of [".env", ".tracker", "private", "config/settings.json"]) assert.ok(!existsSync(name));

const key = randomBytes(32);
process.env.HRAUTO_PICKER_KEY = key.toString("base64");
const { startDesktopServer } = await import(entry("server"));
const server = startDesktopServer(0);
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const { token, header } = await (await fetch(origin + "/api/operator/session")).json();
async function request(path, expected, body, headers = {}) {
  const response = await fetch(origin + path, body ? {
    method: "POST", headers: { ...headers, [header]: token, "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : {});
  const text = await response.text();
  assert.equal(response.status, expected);
  assert.ok(!text.includes("HRAUTO_RELEASE_CANARY_"), "Private deployment input echoed by " + path);
  return text;
}

try {
  const initial = JSON.parse(await request("/api/settings", 200));
  assert.equal(initial.configuration.state, "missing");
  assert.equal(initial.settings.annualDates.jobEndDate, "");
  assert.equal(initial.settings.operator.timekeeperName, "");
  assert.equal(initial.credentials.ucpathPassword, false);
  assert.deepEqual(JSON.parse(await request("/api/ocr/key-status", 200)), []);
  assert.equal(JSON.parse(await request("/api/sharepoint-download/list", 200))[0].configured, false);
  assert.equal(JSON.parse(await request("/api/ai-assist/status", 200)).configured, false);
  assert.equal(JSON.parse(await request("/api/data-bank", 200)).bank, null);
  await request("/api/account", 503, { action: "status" });
  assert.match(await request("/capture/local", 200), /<title>Capture<\/title>/);
  assert.ok((await request("/capture-assets/heic2any.min.js", 200)).length > 1000);
  await request("/api/settings", 400, { password: "HRAUTO_RELEASE_CANARY_BODY" });
  const worker = await import(entry("worker"));
  const { getTimekeeperName, getJobEndDate, PATHS } = worker;
  assert.throws(getTimekeeperName, /TIMEKEEPER_NAME/);
  assert.throws(getJobEndDate, /ANNUAL_DATES_END/);
  assert.equal(PATHS.i9ActionHistoryPath, "");
  const root = join(data, "workspace");
  assert.equal(initial.workspace.path, root);
  assert.ok(initial.workspace.available);
  assert.equal(PATHS.dataRostersDir, join(root, "Inputs/Rosters"));
  assert.equal(PATHS.dataDocumentsDir, join(root, "Inputs/Documents"));
  assert.equal(PATHS.i9CheckTrackerPath, join(root, "Outputs/Reports/i9-check-tracker.xlsx"));
  assert.ok(!existsSync(root));
  const draft = { kind: "new", workflow: "separations", text: "50123", dryRun: false, priority: false, preset: "full" };
  assert.match(await request("/api/runs/plan", 400, draft), /timekeeper name/);
  await checkWorkspace(worker, root);
  const transfer = { ...draft, workflow: "salary-cost-transfer", text: "10000001 02/29/2028 00001234", dryRun: true };
  const plan = JSON.parse(await request("/api/runs/plan", 200, transfer));
  assert.equal(plan.result.count, 1);
  assert.match(await request("/api/runs/plan", 400, { ...transfer, text: "10000001 02/29/2027 00001234" }), /real calendar date/);
  process.env.TIMEKEEPER_NAME = "Deployment";
  process.env.ANNUAL_DATES_END = "6/30/2029";
  process.env.ONBOARDING_ROSTER_URL = "https://example.invalid/HRAUTO_RELEASE_CANARY_LINK";
  process.env.UCPATH_PASSWORD = "HRAUTO_RELEASE_CANARY_PASSWORD";
  const configured = JSON.parse(await request("/api/settings", 200));
  assert.equal(configured.credentials.ucpathPassword, true);
  assert.equal(configured.credentials.onboardingRosterUrl, true);
  assert.equal(getTimekeeperName(), "Deployment");
  assert.equal(getJobEndDate(), "6/30/2029");
  assert.equal(JSON.parse(await request("/api/sharepoint-download/list", 200))[0].configured, true);
  const settings = JSON.parse(await request("/api/settings", 200)).override;
  Object.assign(settings.paths, { i9ActionHistoryPath: "history.xlsx", electionsCsv: "votes.csv" });
  writeFileSync("config/settings.json", JSON.stringify(settings));
  await request("/api/settings", 200, {
    operator: { timekeeperName: "Profile" }, annualDates: { jobEndDate: "1/31/2030" },
    paths: settings.paths,
  });
  assert.equal(getTimekeeperName(), "Profile");
  assert.equal(getJobEndDate(), "1/31/2030");
  const restarted = await import(entry("worker") + "?profile");
  assert.equal(restarted.getTimekeeperName(), "Profile");
  assert.equal(restarted.PATHS.downloadsDir, join(settings.paths.workspaceDir, "Outputs/Downloads"));
  assert.equal(restarted.PATHS.i9ActionHistoryPath, join(data, "data/rosters/history.xlsx"));
  process.env.HRAUTO_I9_ACTION_HISTORY = join(data, "alternate history.xlsx");
  process.env.I9_CHECK_TRACKER_PATH = join(data, "retention.xlsx");
  const deployed = await import(entry("worker") + "?deployment");
  assert.equal(deployed.PATHS.i9ActionHistoryPath, join(data, "alternate history.xlsx"));
  assert.equal(deployed.PATHS.i9CheckTrackerPath, join(data, "retention.xlsx"));
  assert.ok(!existsSync(join(tracker, "daemons")));
  assert.ok(!existsSync(".tracker"));
  console.log("Verified isolated settings, credential guards, deployment overrides and Capture assets");
} finally {
  server.close();
  await once(server, "close");
}

function choose(workspaceDir) {
  return request("/api/settings", 200, { paths: { workspaceDir } }, {
    "x-workspace-proof": createHmac("sha256", key).update("choose|" + workspaceDir).digest("base64"),
  });
}

async function checkWorkspace(worker, root) {
  const path = join(dirname(data), "Local · résumé");
  const paths = { workspaceDir: path };
  const proof = { "x-workspace-proof": createHmac("sha256", key).update("choose|" + path).digest("base64") };
  const download = { action: "export", filename: "sample-logs.txt", content: "first" };
  assert.equal((await fetch(origin + "/api/workspace", { method: "POST", body: JSON.stringify(download) })).status, 401);
  await request("/api/workspace", 400, { ...download, filename: "../bad.json" });
  await request("/api/workspace", 400, { action: "open", path });
  await request("/api/workspace", 200, download);
  await request("/api/settings", 400, { paths: { downloadsDir: path } });
  await request("/api/settings", 400, { paths });
  await request("/api/settings", 400, { paths }, proof);
  mkdirSync(path);
  await request("/api/settings", 400, { paths: { workspaceDir: data } }, proof);
  const db = new DatabaseSync(join(tracker, "state.db"));
  db.exec("INSERT INTO runs(workflow,tracker_date,item_id,run_id,first_any_ts,latest_tracker_ts,latest_status,updated_at) " +
    "VALUES('crm-doc-download','2026-01-02','fixture','batch','2026-01-02','2026-01-02','running','2026-01-02')");
  assert.match(await request("/api/settings", 400, { paths }, proof), /queued and running/);
  assert.equal(worker.PATHS.reportsDir, join(root, "Outputs/Reports"));
  db.exec("UPDATE runs SET latest_status='done' WHERE run_id='batch'");
  db.close();
  await choose(path);
  assert.deepEqual(readdirSync(path), []);
  await request("/api/workspace", 200, { ...download, content: "second" });
  await request("/api/workspace", 200, { ...download, content: "third" });
  assert.equal(readFileSync(join(root, "Outputs/Downloads/sample-logs.txt"), "utf8"), "first");
  assert.equal(readFileSync(join(path, "Outputs/Downloads/sample-logs.txt"), "utf8"), "second");
  assert.equal(readFileSync(join(path, "Outputs/Downloads/sample-logs (2).txt"), "utf8"), "third");
  await checkDocuments(worker, path);
  const workbook = join(path, "Outputs/Reports/i9-check-tracker.xlsx");
  await worker.appendI9CheckTrackerRow(worker.PATHS.i9CheckTrackerPath, { employeeName: "Synthetic", action: "Keep" });
  assert.ok(readFileSync(workbook).length > 100);
  const backup = join(process.cwd(), "config/settings.json.bak");
  mkdirSync(backup);
  const failure = await request("/api/settings", 400, { paths: { workspaceDir: root } }, {
    "x-workspace-proof": createHmac("sha256", key).update("choose|" + root).digest("base64"),
  });
  assert.match(failure, /profile permissions/);
  assert.equal(worker.PATHS.downloadsDir, join(path, "Outputs/Downloads"));
  assert.equal(JSON.parse(await request("/api/settings", 200)).workspace.path, path);
  renameSync(backup, backup + "-collision");
  await choose(root);
  assert.equal(worker.PATHS.i9CheckTrackerPath, workbook);
  assert.equal(worker.PATHS.downloadsDir, join(root, "Outputs/Downloads"));
  assert.equal(readFileSync(join(path, "Outputs/Downloads/sample-logs.txt"), "utf8"), "second");
}

async function checkDocuments(worker, path) {
  const roster = join(path, "Inputs/Rosters");
  mkdirSync(roster, { recursive: true });
  await worker.saveRoster({ saveAs: file => writeFileSync(file, "id,name") }, worker.PATHS.dataRostersDir, "Sample.csv");
  const listing = JSON.parse(await request("/api/rosters", 200));
  assert.equal(listing[0].path, join(roster, "Sample.csv"));
  const crm = join(path, "Outputs/CRM Documents");
  const folder = worker.buildCrmDocumentDownloadPath({ firstName: "Test", lastName: "Example", middleName: "Alex" },
    { date: new Date(2026, 0, 2) });
  assert.equal(folder, join(crm, "2026-01-02/Example, Test A. EID"));
  assert.equal(dirname(worker.resolveArchivePath(folder, "abcd1234-5555")), crm);
  const bytes = Buffer.from("%PDF-1.7 synthetic fixture");
  const response = { ok: () => true, body: () => bytes, headers: () => ({}) };
  const page = { context: () => ({ request: { get: () => response } }) };
  await worker.downloadCrmIdocsDocuments(page, folder, { viewerInfo: { totalDocs: 1, hash: "test" }, docIndices: [0] });
  assert.deepEqual(readFileSync(join(folder, "Signed Offer Letter.pdf")), bytes);
}

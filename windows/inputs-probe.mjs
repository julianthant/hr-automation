import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const program = dirname(process.execPath);
const entry = name => pathToFileURL(join(program, "dist/desktop", name + ".mjs"));
const data = process.env.HRAUTO_DESKTOP_DATA;
const tracker = join(data, "tracker");
assert.equal(process.cwd(), join(data, "profile"));
assert.equal(process.env.HRAUTO_TRACKER_DIR, tracker);
for (const name of [".env", ".tracker", "private", "config/settings.json"]) assert.ok(!existsSync(name));

const { startDesktopServer } = await import(entry("server"));
const server = startDesktopServer(0);
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const { token, header } = await (await fetch(origin + "/api/operator/session")).json();
async function request(path, expected, body) {
  const response = await fetch(origin + path, body ? {
    method: "POST", headers: { [header]: token, "Content-Type": "application/json" }, body: JSON.stringify(body),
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
  const { getTimekeeperName, getJobEndDate, PATHS } = await import(entry("worker"));
  assert.throws(getTimekeeperName, /TIMEKEEPER_NAME/);
  assert.throws(getJobEndDate, /ANNUAL_DATES_END/);
  assert.equal(PATHS.i9ActionHistoryPath, "");
  assert.equal(PATHS.dataRostersDir, join(tracker, "rosters"));
  assert.equal(PATHS.i9CheckTrackerPath, join(data, "data/reports/i9-check-tracker.xlsx"));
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
  await request("/api/settings", 200, {
    operator: { timekeeperName: "Profile" }, annualDates: { jobEndDate: "1/31/2030" },
    paths: { i9ActionHistoryPath: "history.xlsx", electionsCsv: "votes.csv" },
  });
  assert.equal(getTimekeeperName(), "Profile");
  assert.equal(getJobEndDate(), "1/31/2030");
  const restarted = await import(entry("worker") + "?profile");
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

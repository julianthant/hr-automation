import { createDashboardContext } from "@hr-automation/server/listener";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test, vi } from "vitest";
import { Hono } from "hono";
import { openStateDb, closeStateDb } from "@hr-automation/tracker/state/db";
import { effectiveSettings } from "@hr-automation/tracker/settings/general";
import { OperatorSettingsOverrideSchema } from "@hr-automation/tracker/settings/schema";
import { readOperatorSettingsFileState } from "@hr-automation/tracker/settings/store";
import { registerSettingsRoutes } from "../../../apps/server/src/http/routes/settings.js";
import { resolveRosterDirs } from "@hr-automation/services/matching/roster-loader";
import { resolveI9ActionHistoryPath } from "@hr-automation/services/matching/employee-action-history";
import { loadElectionsTracker, clearCache } from "../../../src/workflows/kronos-pay-rule/csv-lookup.js";
import { buildSharePointListHandler, buildSharePointRosterDownloadHandler } from "../../../src/workflows/sharepoint-download/index.js";
import { validateEnv } from "@hr-automation/platform/credentials";

const roots: string[] = [];
function root() {
  const path = mkdtempSync(join(tmpdir(), "runtime inputs "));
  roots.push(path);
  return path;
}

afterEach(() => {
  vi.unstubAllEnvs();
  clearCache();
  for (const path of roots.splice(0)) {
    closeStateDb(path);
    rmSync(path, { recursive: true, force: true });
  }
});

test("calendar dates, workbook inputs and endpoint credentials are validated by the settings boundary", () => {
  for (const input of [
    { annualDates: { jobEndDate: "2/29/2027" } },
    { paths: { electionsCsv: "elections.xlsx" } },
    { paths: { i9ActionHistoryPath: "action.csv" } },
    { urls: { i9: "https://operator:canary@example.invalid" } },
    { urls: { kualiSpace: "https://" } },
    { operator: { password: "canary" } },
  ]) assert.equal(OperatorSettingsOverrideSchema.safeParse(input).success, false);
  const override = OperatorSettingsOverrideSchema.parse({
    annualDates: { jobEndDate: "2/29/2028" },
    paths: { electionsCsv: " votes.csv ", i9ActionHistoryPath: "report.xlsx" },
    operator: { timekeeperName: " Local Choice " },
  });
  const settings = effectiveSettings(override, { TIMEKEEPER_NAME: "Fallback", ANNUAL_DATES_END: "1/2/2030" });
  assert.equal(settings.operator.timekeeperName, "Local Choice");
  assert.equal(settings.annualDates.jobEndDate, "2/29/2028");
  assert.equal(settings.paths.electionsCsv, "votes.csv");
  assert.equal(settings.paths.i9ActionHistoryPath, "report.xlsx");
});

test("invalid deployment fallbacks cannot appear as valid defaults", () => {
  const settings = effectiveSettings(null, { TIMEKEEPER_NAME: "  ", ANNUAL_DATES_END: "2/31/2027" });
  assert.equal(settings.operator.timekeeperName, "");
  assert.equal(settings.annualDates.jobEndDate, "");
  vi.stubEnv("UCPATH_USER_ID", " ");
  vi.stubEnv("UCPATH_PASSWORD", "HRAUTO_RELEASE_CANARY_PASSWORD");
  assert.throws(validateEnv, (error: Error) =>
    error.message.includes("UCPATH_USER_ID") && !error.message.includes("PASSWORD"));
});

test("settings errors omit parser excerpts, unexpected keys and submitted secrets", async () => {
  const dir = root();
  mkdirSync(join(dir, "config"));
  const canary = "HRAUTO_RELEASE_CANARY_UNKNOWN";
  for (const body of ['{"display":' + canary, JSON.stringify({ [canary]: canary })]) {
    writeFileSync(join(dir, "config/settings.json"), body);
    const state = readOperatorSettingsFileState(dir);
    assert.equal(state.state, "fault");
    assert.ok(!JSON.stringify(state).includes(canary));
    const app = new Hono();
    registerSettingsRoutes(app, createDashboardContext({ repoRoot: dir, dir, stateDb: openStateDb(dir) }));
    const response = await app.request("/api/settings", {
      method: "POST", headers: { "content-type": "application/json" }, body,
    });
    assert.equal(response.status, 400);
    assert.ok(!(await response.text()).includes(canary));
  }
});

test("invalid roster links stay disabled and cannot launch or echo the link", async () => {
  for (const value of ["http://example.invalid/canary", "https://a:canary@example.invalid", "canary"]) {
    const options = { getEnv: () => value, runWorkflowFn: vi.fn() };
    assert.equal(buildSharePointListHandler(options)()[0].configured, false);
    const result = await buildSharePointRosterDownloadHandler(options)({ id: "onboarding" });
    assert.equal(result.status, 400);
    assert.match(JSON.stringify(result.body), /ONBOARDING_ROSTER_URL/);
    assert.ok(!JSON.stringify(result).includes("canary"));
    assert.equal(options.runWorkflowFn.mock.calls.length, 0);
  }
});

test("missing roster inputs report the affected setting without exposing private paths", () => {
  const path = join(root(), "HRAUTO_RELEASE_CANARY_UNKNOWN");
  vi.stubEnv("HRAUTO_ELECTIONS_CSV", path + ".csv");
  assert.throws(loadElectionsTracker, (error: Error) =>
    error.message.includes("HRAUTO_ELECTIONS_CSV") && !error.message.includes("CANARY"));
  assert.throws(() => resolveI9ActionHistoryPath(path + ".xlsx"), (error: Error) =>
    error.message.includes("i9ActionHistoryPath") && !error.message.includes("CANARY"));
});

test("implicit desktop roster searches stay in the host tracker and honor explicit isolation", () => {
  const data = root();
  const tracker = join(data, "tracker");
  vi.stubEnv("HRAUTO_DESKTOP_DATA", data);
  vi.stubEnv("HRAUTO_TRACKER_DIR", tracker);
  assert.deepEqual(resolveRosterDirs(), [join(tracker, "rosters"), join(tracker, "sharepoint")]);
  const other = root();
  assert.deepEqual(resolveRosterDirs(other), [join(other, "rosters"), join(other, "sharepoint")]);
});

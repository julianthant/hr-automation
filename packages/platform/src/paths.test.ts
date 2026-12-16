import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "vitest";
import { resolveOperatorPaths } from "./paths.js";

const project = join(process.cwd(), "fixture app");
const home = join(project, "user");
const locations = { project, home, settings: {} };

test("preserves the existing operator layout independently of the working directory", () => {
  const paths = resolveOperatorPaths(locations);
  assert.equal(paths.trackerDir, ".tracker");
  assert.equal(paths.onboardingDocsDir, join(project, "data", "onboarding"));
  assert.equal(paths.i9CheckTrackerPath, join(project, "data", "reports", "i9-check-tracker.xlsx"));
  assert.equal(paths.ukgSessionSep, join(home, "ukg_session_sep"));
});

test("keeps redirected reports, CRM, tracker and workbook overrides independent", () => {
  const settings = { reportsDir: "Reporting", onboardingDocsDir: "CRM output", downloadsDir: "" };
  const paths = resolveOperatorPaths({ ...locations, settings, trackerDir: "isolated" });
  assert.equal(paths.trackerDir, "isolated");
  assert.equal(paths.downloadsDir, join(project, "data", "downloads"));
  assert.equal(paths.onboardingDocsDir, "CRM output");
  assert.equal(paths.i9CheckTrackerPath, join("Reporting", "i9-check-tracker.xlsx"));
  const override = { ...locations, settings: { ...settings, i9CheckTrackerPath: "settings.xlsx" } };
  assert.equal(resolveOperatorPaths(override).i9CheckTrackerPath, "settings.xlsx");
  assert.equal(resolveOperatorPaths({ ...override, workbook: "env.xlsx" }).i9CheckTrackerPath, "env.xlsx");
});

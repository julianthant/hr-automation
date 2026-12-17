import { dirname, resolve } from "node:path";
import { effectiveSettings } from "@hr-automation/tracker/settings/general";
import { readOperatorSettingsOverride } from "@hr-automation/tracker/settings/store";
import { inspect } from "@hr-automation/platform/profile";
import { checkDirectory, desktop, packagedFiles, unavailable, verifyWorkspace, workspaceRoot } from "@hr-automation/tracker/desktop/workspace";

export function setupProblem(workflow: string, omitted: readonly string[] = []) {
  if (!desktop) return;
  const override = readOperatorSettingsOverride();
  const paths = override?.paths;
  if (["separations", "i9-check"].includes(workflow) && !effectiveSettings(override).operator.timekeeperName) {
    return "Enter your timekeeper name in Settings > General.";
  }
  try {
    if (workflow === "i9-check") {
      const workbook = packagedFiles(desktop, paths, process.env.I9_CHECK_TRACKER_PATH).i9CheckTrackerPath;
      if (!paths?.reportsDir && !paths?.i9CheckTrackerPath && !process.env.I9_CHECK_TRACKER_PATH &&
          workbook.startsWith(workspaceRoot(desktop, paths))) verifyWorkspace(desktop, paths, true, "reportsDir");
      inspect(resolve(workbook), "file");
      checkDirectory(dirname(resolve(workbook)), true);
    }
    if (workflow === "crm-doc-download" || (workflow === "onboarding" && !omitted.includes("pdf-download"))) {
      if (paths?.onboardingDocsDir) checkDirectory(resolve(paths.onboardingDocsDir), true);
      else verifyWorkspace(desktop, paths, true, "onboardingDocsDir");
    }
    if (workflow === "sharepoint-download") verifyWorkspace(desktop, paths, true, "dataRostersDir");
  } catch {
    return unavailable;
  }
}

export function requireSetup(workflow: string, omitted?: readonly string[]) {
  const problem = setupProblem(workflow, omitted);
  if (problem) throw new Error(problem);
}

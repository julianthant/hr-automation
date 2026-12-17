import { join, resolve } from "node:path";

export function desktopPaths(data: string) {
  return {
    profile: join(data, "profile"),
    tracker: join(data, "tracker"),
    browser: join(data, "browser"),
  };
}

interface OperatorPaths {
  reportsDir?: string;
  downloadsDir?: string;
  onboardingDocsDir?: string;
  i9CheckTrackerPath?: string;
}

interface Locations {
  project: string;
  home: string;
  settings: OperatorPaths;
  trackerDir?: string;
  workbook?: string;
  actionHistory?: string;
  workspace?: string;
}

export function workspacePaths(root: string) {
  return {
    dataRostersDir: join(root, "Inputs", "Rosters"),
    dataDocumentsDir: join(root, "Inputs", "Documents"),
    onboardingDocsDir: join(root, "Outputs", "CRM Documents"),
    reportsDir: join(root, "Outputs", "Reports"),
    downloadsDir: join(root, "Outputs", "Downloads"),
  };
}

export function resolveOperatorPaths({ project, home, settings, trackerDir, workbook, actionHistory, workspace }: Locations) {
  const data = join(project, "data");
  const files = workspace ? workspacePaths(workspace) : undefined;
  const reportsDir = settings.reportsDir || files?.reportsDir || join(data, "reports");
  const dataRostersDir = join(data, "rosters");
  return {
    reportsDir,
    downloadsDir: settings.downloadsDir || files?.downloadsDir || join(data, "downloads"),
    onboardingDocsDir: settings.onboardingDocsDir || files?.onboardingDocsDir || join(data, "onboarding"),
    dataRostersDir: files?.dataRostersDir || dataRostersDir,
    dataDocumentsDir: files?.dataDocumentsDir || join(data, "documents"),
    i9ActionHistoryPath: actionHistory ? resolve(dataRostersDir, actionHistory) : "",
    i9CheckTrackerPath: workbook || settings.i9CheckTrackerPath || join(reportsDir, "i9-check-tracker.xlsx"),
    ukgSessionBase: join(home, "ukg_session"),
    ukgSessionSep: join(home, "ukg_session_sep"),
    trackerDir: trackerDir ?? ".tracker",
  } as const;
}

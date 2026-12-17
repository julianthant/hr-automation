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
}

export function resolveOperatorPaths({ project, home, settings, trackerDir, workbook, actionHistory }: Locations) {
  const data = join(project, "data");
  const reportsDir = settings.reportsDir || join(data, "reports");
  const dataRostersDir = join(data, "rosters");
  return {
    reportsDir,
    downloadsDir: settings.downloadsDir || join(data, "downloads"),
    onboardingDocsDir: settings.onboardingDocsDir || join(data, "onboarding"),
    dataRostersDir,
    dataDocumentsDir: join(data, "documents"),
    i9ActionHistoryPath: actionHistory ? resolve(dataRostersDir, actionHistory) : "",
    i9CheckTrackerPath: workbook || settings.i9CheckTrackerPath || join(reportsDir, "i9-check-tracker.xlsx"),
    ukgSessionBase: join(home, "ukg_session"),
    ukgSessionSep: join(home, "ukg_session_sep"),
    trackerDir: trackerDir ?? ".tracker",
  } as const;
}

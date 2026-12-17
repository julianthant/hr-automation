import { homedir } from "os";
import { desktopPaths, resolveOperatorPaths } from "@hr-automation/platform/paths";
import { join } from "path";

import { currentFiles } from "@hr-automation/tracker/desktop/workspace";
import { screenshotsDir } from "@hr-automation/tracker/paths";
import {
  applyOperatorSettingsToEnv,
  loadMergedOperatorSettings,
  readOperatorSettingsOverride,
} from "@hr-automation/tracker/settings/store";
import { effectiveSettings } from "@hr-automation/tracker/settings/general";
import { EnvValidationError } from "@hr-automation/platform/credentials";

applyOperatorSettingsToEnv();
const SETTINGS = loadMergedOperatorSettings();

declare const __HRAUTO_STAGED__: boolean;
const locations = resolveOperatorPaths({
  project: process.env.HRAUTO_DESKTOP_DATA || join(import.meta.dirname, "../../.."),
  home: process.env.HRAUTO_DESKTOP_DATA ? desktopPaths(process.env.HRAUTO_DESKTOP_DATA).browser : homedir(),
  settings: SETTINGS.paths,
  actionHistory: process.env.HRAUTO_I9_ACTION_HISTORY?.trim() || SETTINGS.paths.i9ActionHistoryPath ||
    (typeof __HRAUTO_STAGED__ === "undefined" ? "Employee Action History Report  7-8-26.xlsx" : ""),
  trackerDir: process.env.HRAUTO_TRACKER_DIR,
  workbook: process.env.I9_CHECK_TRACKER_PATH,
});

export const PATHS = {
  ...locations,
  get dataRostersDir() { return currentFiles(locations).dataRostersDir; },
  get dataDocumentsDir() { return currentFiles(locations).dataDocumentsDir; },
  get reportsDir() { return currentFiles(locations).reportsDir; },
  get downloadsDir() { return currentFiles(locations).downloadsDir; },
  get onboardingDocsDir() { return currentFiles(locations).onboardingDocsDir; },
  get i9CheckTrackerPath() { return currentFiles(locations).i9CheckTrackerPath; },
  screenshotDir: screenshotsDir(locations.trackerDir),
} as const;

export const TIMEOUTS = {
  fast: 5_000,
  normal: 10_000,
  navigation: SETTINGS.timeouts.navigationMs,
  longNavigation: SETTINGS.timeouts.longNavigationMs,
  ukgNavigation: SETTINGS.timeouts.ukgNavigationMs,
  duoApproval: SETTINGS.timeouts.duoApprovalSeconds,
  duoApprovalCrm: SETTINGS.timeouts.duoApprovalCrmSeconds,
  retryDelay: SETTINGS.timeouts.retryDelayMs,
  uiSettle: 2_000,
} as const;

export const SCREEN = {
  width: SETTINGS.display.screenWidth,
  height: SETTINGS.display.screenHeight,
} as const;

export const ANNUAL_DATES = {
  jobEndDate: process.env.ANNUAL_DATES_END || SETTINGS.annualDates.jobEndDate,
  kronosDefaultEndDate: process.env.KRONOS_DEFAULT_END_DATE ?? SETTINGS.annualDates.kronosDefaultEndDate,
  kronosDefaultStartDate: process.env.KRONOS_DEFAULT_START_DATE ?? SETTINGS.annualDates.kronosDefaultStartDate,
} as const;

export function getJobEndDate(): string {
  const date = effectiveSettings(readOperatorSettingsOverride()).annualDates.jobEndDate;
  if (!date) throw new EnvValidationError(["annualDates.jobEndDate (Settings > General) or ANNUAL_DATES_END"]);
  return date;
}

export function getTimekeeperName(): string {
  const name = effectiveSettings(readOperatorSettingsOverride()).operator.timekeeperName;
  if (!name) throw new EnvValidationError(["operator.timekeeperName (Settings > General) or TIMEKEEPER_NAME"]);
  return name;
}

export const KUALI_SPACE_URL =
  SETTINGS.urls.kualiSpace || "https://ucsd.kualibuild.com/build/space/5e47518b90adda9474c14adb";
export const NEW_KRONOS_URL = SETTINGS.urls.newKronos || "https://ucsd-sso.prd.mykronos.com/wfd/home";
export const CRM_ENTRY_URL = SETTINGS.urls.crmEntry || "https://crm.ucsd.edu/hr";

export const ONBASE_URL = SETTINGS.urls.onbase || "https://ucsd.hylandcloud.com/251ids/NavPanel.aspx";

export const CRM_SEARCH_URL =
  SETTINGS.urls.crmSearch || "https://act-crm.my.site.com/hr/ONB_SearchOnboardings";

export const CRM_SECTION_URLS: Record<string, string> = {
  "UCPath Entry Sheet": "https://act-crm.my.site.com/hr/ONB_PPSEntrySheet",
  "Onboarding History": "https://act-crm.my.site.com/hr/ONB_ShowOnboardingHistory",
};

export const UCPATH_SMART_HR_URL =
  SETTINGS.urls.ucpathSmartHr ||
  "https://ucphrprdpub.universityofcalifornia.edu/psc/ucphrprd/EMPLOYEE/HRMS/c/NUI_FRAMEWORK.PT_AGSTARTPAGE_NUI.GBL?CONTEXTIDPARAMS=TEMPLATE_ID%3aPTPPNAVCOL&scname=ADMN_UC_ADMIN_LOC_HIRE_NAVCOLL&PanelCollapsible=Y&PTPPB_GROUPLET_ID=UC_HIRE_TASKS_TILE_FL&CRefName=UC_HIRE_TASKS_TILE_FL&AJAXTRANSFER=Y";

export const I9_URL = SETTINGS.urls.i9 || "https://i9complete.ucop.edu";

export const I9_APP_URL = "https://wwwe.i9complete.com";

export const UKG_URL =
  SETTINGS.urls.ukg ||
  "https://ucsd.kronos.net/wfcstatic/applications/navigator/html5/dist/container/index.html?version=8.1.18.502#/";

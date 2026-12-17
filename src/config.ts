// ─── Global configuration ───
// Shared URLs and constants used across all workflows.

import { homedir } from "os";
import { desktopPaths, resolveOperatorPaths } from "@hr-automation/platform/paths";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

import { currentFiles } from "@hr-automation/tracker/desktop/workspace";
import { screenshotsDir } from "@hr-automation/tracker/paths";
import {
  applyOperatorSettingsToEnv,
  loadMergedOperatorSettings,
  readOperatorSettingsOverride,
} from "@hr-automation/tracker/settings/store";
import { effectiveSettings } from "@hr-automation/tracker/settings/general";
import { EnvValidationError } from "./utils/env.js";

// Operator settings (`config/settings.json`) layer in UNDER explicit env vars
// and OVER the hardcoded defaults below: env > settings.json > default. An empty
// / missing file is a no-op (every settings default mirrors a literal here).
// `applyOperatorSettingsToEnv` populates the cross-module env-backed knobs (OCR,
// feature flags, nav retries, separations window) BEFORE anything reads them;
// the config.ts-owned constants below read the merged settings directly.
applyOperatorSettingsToEnv();
const SETTINGS = loadMergedOperatorSettings();

declare const __HRAUTO_STAGED__: boolean;
const locations = resolveOperatorPaths({
  project: process.env.HRAUTO_DESKTOP_DATA || join(dirname(fileURLToPath(import.meta.url)), ".."),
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

// ─── Timeouts (ms) ──────────────────────────────────────────

export const TIMEOUTS = {
  fast: 5_000,
  normal: 10_000,
  navigation: SETTINGS.timeouts.navigationMs,
  longNavigation: SETTINGS.timeouts.longNavigationMs,
  ukgNavigation: SETTINGS.timeouts.ukgNavigationMs,
  duoApproval: SETTINGS.timeouts.duoApprovalSeconds,       // seconds (used by duo-poll.ts)
  duoApprovalCrm: SETTINGS.timeouts.duoApprovalCrmSeconds, // seconds
  retryDelay: SETTINGS.timeouts.retryDelayMs,
  // Short, fixed (not settings-backed) pause after a UI action — a click or
  // dismissal — before the next read, e.g. letting a PeopleSoft sidebar
  // collapse/expand settle. Not navigation-scale; keep separate from `fast`.
  uiSettle: 2_000,
} as const;

// ─── Screen layout ──────────────────────────────────────────

export const SCREEN = {
  width: SETTINGS.display.screenWidth,
  height: SETTINGS.display.screenHeight,
} as const;

// ─── Annual dates (UPDATE EACH FISCAL YEAR) ─────────────────
// Each value is overrideable via env var — see .env.example:
//   ANNUAL_DATES_END         → jobEndDate            (e.g. 06/30/2027)
//   KRONOS_DEFAULT_END_DATE  → kronosDefaultEndDate  (e.g. 2/1/2027)
//   KRONOS_DEFAULT_START_DATE → kronosDefaultStartDate (e.g. 1/1/2017)
// The onboarding fallback is resolved when the workflow needs it.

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

// ─── Separations ─────────────────────────────────────────────
// TIMEKEEPER_NAME comes from .env (or the Settings page) — used by
// fillTimekeeperTasks (Kuali). Validated lazily so dashboard/other commands
// don't require it at startup. Read the latest preference on each use.
export function getTimekeeperName(): string {
  const name = effectiveSettings(readOperatorSettingsOverride()).operator.timekeeperName;
  if (!name) throw new EnvValidationError(["operator.timekeeperName (Settings > General) or TIMEKEEPER_NAME"]);
  return name;
}

// ─── URLs not yet centralized ───────────────────────────────
// Each URL is operator-overrideable via the Settings page (`settings.urls.*`).
// An empty/unset setting falls back to the production default literal below, so
// an unconfigured install is byte-identical. Use an override only to point a
// system at an alternate/test instance.

export const KUALI_SPACE_URL =
  SETTINGS.urls.kualiSpace || "https://ucsd.kualibuild.com/build/space/5e47518b90adda9474c14adb";
export const NEW_KRONOS_URL = SETTINGS.urls.newKronos || "https://ucsd-sso.prd.mykronos.com/wfd/home";
export const CRM_ENTRY_URL = SETTINGS.urls.crmEntry || "https://crm.ucsd.edu/hr";

/** OnBase (Hyland) document management — UCSD Shibboleth SSO entry point. */
export const ONBASE_URL = SETTINGS.urls.onbase || "https://ucsd.hylandcloud.com/251ids/NavPanel.aspx";

// --- CRM ---

/** ACT CRM onboarding search page (accepts ?q= email param). */
export const CRM_SEARCH_URL =
  SETTINGS.urls.crmSearch || "https://act-crm.my.site.com/hr/ONB_SearchOnboardings";

/** ACT CRM section URL mappings — record ID appended as ?id= param. */
export const CRM_SECTION_URLS: Record<string, string> = {
  "UCPath Entry Sheet": "https://act-crm.my.site.com/hr/ONB_PPSEntrySheet",
  "Onboarding History": "https://act-crm.my.site.com/hr/ONB_ShowOnboardingHistory",
};

// --- UCPath ---

/** UCPath Smart HR Tasks page — must use ucphrprdpub subdomain (not ucpath.) to avoid re-triggering SSO. */
export const UCPATH_SMART_HR_URL =
  SETTINGS.urls.ucpathSmartHr ||
  "https://ucphrprdpub.universityofcalifornia.edu/psc/ucphrprd/EMPLOYEE/HRMS/c/NUI_FRAMEWORK.PT_AGSTARTPAGE_NUI.GBL?CONTEXTIDPARAMS=TEMPLATE_ID%3aPTPPNAVCOL&scname=ADMN_UC_ADMIN_LOC_HIRE_NAVCOLL&PanelCollapsible=Y&PTPPB_GROUPLET_ID=UC_HIRE_TASKS_TILE_FL&CRefName=UC_HIRE_TASKS_TILE_FL&AJAXTRANSFER=Y";

// --- I9 ---

/**
 * I-9 Complete entry URL — the UCOP portal landing page. Its "Tracker I-9
 * Complete Application" link fires the campus SSO SAML flow
 * (samlproxy.ucop.edu WAYF → UCSD TritON Shibboleth → Duo), which lands on the
 * authenticated app host `I9_APP_URL`. This replaced the old direct vendor
 * login (`stse.i9complete.com`) on 2026-07-01 — auth is now UCSD SSO + Duo,
 * not a standalone i9 email/password. See `src/systems/i9/login.ts`.
 */
export const I9_URL = SETTINGS.urls.i9 || "https://i9complete.ucop.edu";

/**
 * Authenticated I-9 Complete application host. Stable regardless of the entry
 * portal — the SAML flow always lands here post-Duo. Used for deep-links (e.g.
 * the employee-profile `saveAndContinue` navigation in `create.ts`) that must
 * target the app host directly rather than the UCOP landing page.
 */
export const I9_APP_URL = "https://wwwe.i9complete.com";

// --- UKG (Kronos) ---

/** UKG workforce management dashboard URL. */
export const UKG_URL =
  SETTINGS.urls.ukg ||
  "https://ucsd.kronos.net/wfcstatic/applications/navigator/html5/dist/container/index.html?version=8.1.18.502#/";

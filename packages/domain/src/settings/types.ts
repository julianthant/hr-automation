export interface OperatorIdentitySettings {

  timekeeperName: string;
}

export interface AnnualDateSettings {

  jobEndDate: string;

  kronosDefaultEndDate: string;

  kronosDefaultStartDate: string;
}

export interface DisplaySettings {

  screenWidth: number;

  screenHeight: number;
}

export interface PathSettings {

  reportsDir: string;
  workspaceDir: string;

  downloadsDir: string;

  onboardingDocsDir: string;

  i9CheckTrackerPath: string;
  i9ActionHistoryPath: string;
  electionsCsv: string;
}

export interface TimeoutSettings {

  navigationMs: number;

  longNavigationMs: number;

  ukgNavigationMs: number;

  duoApprovalSeconds: number;

  duoApprovalCrmSeconds: number;

  retryDelayMs: number;
}

export interface UrlSettings {

  kualiSpace: string;

  newKronos: string;

  crmEntry: string;

  onbase: string;

  crmSearch: string;

  ucpathSmartHr: string;

  i9: string;

  ukg: string;
}

export interface CaptureSettings {

  width: number;

  maxWidth: number;

  sliceHeight: number;

  sliceOverlap: number;

  maxSlices: number;
}

export interface BrowserHealthSettings {

  monitorTickMs: number;

  maxAutoRefresh: number;

  maxReopen: number;
}

export interface ConcurrencySettings {

  defaultWorkers: number;
}

export interface DaemonSettings {

  idleMs: number;

  idleRepollMs: number;
}

export interface PerformanceSettings {

  navigationRetries: number;

  separationTerminationWindowDays: number;
}

export interface OcrSettings {

  secondOpinionMax: number;

  pageMaxWaitMs: number;

  tier1PatienceMs: number;

  pageConcurrency: number;

  disambigConcurrency: number;

  suggestConcurrency: number;

  backoffBaseMs: number;

  backoffCapMs: number;

  maxValidationRetries: number;
}

export interface FeatureSettings {

  debugScreenshots: boolean;

  duoWebAuthn: boolean;
}

export interface OperatorSettings {
  notifications: { failure: boolean; awaitingReview: boolean };
  operator: OperatorIdentitySettings;
  annualDates: AnnualDateSettings;
  display: DisplaySettings;
  paths: PathSettings;
  urls: UrlSettings;
  timeouts: TimeoutSettings;
  performance: PerformanceSettings;
  ocr: OcrSettings;
  capture: CaptureSettings;
  browserHealth: BrowserHealthSettings;
  concurrency: ConcurrencySettings;
  daemon: DaemonSettings;
  features: FeatureSettings;
}

export type OperatorSettingsOverride = {
  [K in keyof OperatorSettings]?: Partial<OperatorSettings[K]>;
};

declare const __HRAUTO_STAGED__: boolean;
const staged = typeof __HRAUTO_STAGED__ !== "undefined";

export const DEFAULT_OPERATOR_SETTINGS: OperatorSettings = {
  notifications: { failure: true, awaitingReview: true },
  operator: { timekeeperName: "" },
  annualDates: {
    jobEndDate: staged ? "" : "06/30/2027",
    kronosDefaultEndDate: staged ? "" : "2/1/2026",
    kronosDefaultStartDate: staged ? "" : "1/1/2017",
  },
  display: { screenWidth: 2560, screenHeight: 1440 },
  paths: { workspaceDir: "", reportsDir: "", downloadsDir: "", onboardingDocsDir: "", i9CheckTrackerPath: "", i9ActionHistoryPath: "", electionsCsv: "" },
  urls: {
    kualiSpace: "",
    newKronos: "",
    crmEntry: "",
    onbase: "",
    crmSearch: "",
    ucpathSmartHr: "",
    i9: "",
    ukg: "",
  },
  timeouts: {
    navigationMs: 15_000,
    longNavigationMs: 30_000,
    ukgNavigationMs: 60_000,
    duoApprovalSeconds: 180,
    duoApprovalCrmSeconds: 60,
    retryDelayMs: 5_000,
  },
  performance: { navigationRetries: 10, separationTerminationWindowDays: 14 },
  ocr: {
    secondOpinionMax: 5,
    pageMaxWaitMs: 120_000,
    tier1PatienceMs: 90_000,
    pageConcurrency: 0,
    disambigConcurrency: 4,
    suggestConcurrency: 4,
    backoffBaseMs: 2_000,
    backoffCapMs: 60_000,
    maxValidationRetries: 1,
  },
  capture: { width: 1280, maxWidth: 6000, sliceHeight: 1200, sliceOverlap: 120, maxSlices: 30 },
  browserHealth: { monitorTickMs: 30_000, maxAutoRefresh: 10, maxReopen: 3 },
  concurrency: { defaultWorkers: 4 },
  daemon: { idleMs: 900_000, idleRepollMs: 30_000 },
  features: { debugScreenshots: false, duoWebAuthn: true },
};

export function mergeOperatorSettings(
  override: OperatorSettingsOverride | null | undefined,
): OperatorSettings {
  const base = DEFAULT_OPERATOR_SETTINGS;
  const ov = override ?? {};
  return {
    notifications: { ...base.notifications, ...ov.notifications },
    operator: { ...base.operator, ...ov.operator },
    annualDates: { ...base.annualDates, ...ov.annualDates },
    display: { ...base.display, ...ov.display },
    paths: { ...base.paths, ...ov.paths },
    urls: { ...base.urls, ...ov.urls },
    timeouts: { ...base.timeouts, ...ov.timeouts },
    performance: { ...base.performance, ...ov.performance },
    ocr: { ...base.ocr, ...ov.ocr },
    capture: { ...base.capture, ...ov.capture },
    browserHealth: { ...base.browserHealth, ...ov.browserHealth },
    concurrency: { ...base.concurrency, ...ov.concurrency },
    daemon: { ...base.daemon, ...ov.daemon },
    features: { ...base.features, ...ov.features },
  };
}

export function diffOperatorSettings(s: OperatorSettings): OperatorSettingsOverride {
  const base = DEFAULT_OPERATOR_SETTINGS;
  const out: OperatorSettingsOverride = {};
  for (const section of Object.keys(base) as (keyof OperatorSettings)[]) {
    const sectionDiff: Record<string, unknown> = {};
    const baseSection = base[section] as unknown as Record<string, unknown>;
    const curSection = s[section] as unknown as Record<string, unknown>;
    for (const key of Object.keys(baseSection)) {
      if (curSection[key] !== baseSection[key]) {
        sectionDiff[key] = curSection[key];
      }
    }
    if (Object.keys(sectionDiff).length > 0) {
      (out as Record<string, unknown>)[section] = sectionDiff;
    }
  }
  return out;
}

export function cloneOperatorSettings(s: OperatorSettings): OperatorSettings {
  return {
    notifications: { ...s.notifications },
    operator: { ...s.operator },
    annualDates: { ...s.annualDates },
    display: { ...s.display },
    paths: { ...s.paths },
    urls: { ...s.urls },
    timeouts: { ...s.timeouts },
    performance: { ...s.performance },
    ocr: { ...s.ocr },
    capture: { ...s.capture },
    browserHealth: { ...s.browserHealth },
    concurrency: { ...s.concurrency },
    daemon: { ...s.daemon },
    features: { ...s.features },
  };
}

export interface CredentialStatus {
  ucpathUser: boolean;
  ucpathPassword: boolean;
  timekeeperName: boolean;
  onboardingRosterUrl: boolean;
}

import { join } from "path";
import { PATHS, SCREEN, ANNUAL_DATES } from "@hr-automation/services/config";
import { numEnv } from "@hr-automation/platform/env";

export const REPORTS_DIR = PATHS.reportsDir;

export const SESSION_DIR = PATHS.ukgSessionBase;

export const DEFAULT_START_DATE = ANNUAL_DATES.kronosDefaultStartDate;
export const DEFAULT_END_DATE = ANNUAL_DATES.kronosDefaultEndDate;

export const SCREEN_WIDTH = SCREEN.width;
export const SCREEN_HEIGHT = SCREEN.height;

export const DEFAULT_WORKERS = numEnv("HRAUTO_DEFAULT_WORKERS", 4, { integer: true, min: 1 });

export const TRACKER_PATH = join(import.meta.dirname, "../../../../../src/workflows/old-kronos-reports/kronos-tracker.xlsx");

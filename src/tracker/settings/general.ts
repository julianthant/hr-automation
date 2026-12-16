import { mergeOperatorSettings, type OperatorSettingsOverride } from "../../domain/settings/types.js";

// Explicit operator preferences win. Removing a preference restores the
// deployment fallback. The CRM end date still wins for each individual hire.
export function effectiveSettings(override: OperatorSettingsOverride | null, env = process.env) {
  const settings = mergeOperatorSettings(override);
  settings.operator.timekeeperName = override?.operator?.timekeeperName?.trim() || env.TIMEKEEPER_NAME || "";
  settings.annualDates.jobEndDate = override?.annualDates?.jobEndDate || env.ANNUAL_DATES_END || settings.annualDates.jobEndDate;
  return settings;
}

import { mergeOperatorSettings, type OperatorSettingsOverride } from "../../domain/settings/types.js";
import { dateString, timekeeper } from "./schema.js";

// Explicit operator preferences win. Removing a preference restores the
// deployment fallback. The CRM end date still wins for each individual hire.
export function effectiveSettings(override: OperatorSettingsOverride | null, env = process.env) {
  const settings = mergeOperatorSettings(override);
  const name = override?.operator?.timekeeperName?.trim() || env.TIMEKEEPER_NAME || "";
  settings.operator.timekeeperName = timekeeper.safeParse(name).data ?? "";
  const date = override?.annualDates?.jobEndDate || env.ANNUAL_DATES_END || settings.annualDates.jobEndDate;
  settings.annualDates.jobEndDate = dateString.safeParse(date).data ?? "";
  return settings;
}

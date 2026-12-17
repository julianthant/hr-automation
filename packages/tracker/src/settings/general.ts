import { mergeOperatorSettings, type OperatorSettingsOverride } from "@hr-automation/domain/settings/types";
import { dateString, timekeeper } from "./schema.js";

export function effectiveSettings(override: OperatorSettingsOverride | null, env = process.env) {
  const settings = mergeOperatorSettings(override);
  const name = override?.operator?.timekeeperName?.trim() || env.TIMEKEEPER_NAME || "";
  settings.operator.timekeeperName = timekeeper.safeParse(name).data ?? "";
  const date = override?.annualDates?.jobEndDate || env.ANNUAL_DATES_END || settings.annualDates.jobEndDate;
  settings.annualDates.jobEndDate = dateString.safeParse(date).data ?? "";
  return settings;
}

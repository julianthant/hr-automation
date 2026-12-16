import { it, expect } from "vitest";
import { OperatorSettingsOverrideSchema } from "../../../src/tracker/settings/schema.js";
import { effectiveSettings } from "../../../src/tracker/settings/general.js";
import { settingsOverride } from "../../../src/dashboard/components/settings/settings-forms.js";

it("uses environment defaults until an explicit choice and round-trips alerts", () => {
  const env = { ...process.env, TIMEKEEPER_NAME: "sample", ANNUAL_DATES_END: "06/30/2028" };
  const old = effectiveSettings(null, env);
  expect(old.operator.timekeeperName).toBe("sample");
  const draft = structuredClone(old);
  draft.operator.timekeeperName = "updated";
  draft.annualDates.jobEndDate = "06/30/2027";
  draft.notifications.failure = false;
  const payload = OperatorSettingsOverrideSchema.parse(settingsOverride(draft, old, {}));
  expect(effectiveSettings(payload, env)).toEqual(draft);
});

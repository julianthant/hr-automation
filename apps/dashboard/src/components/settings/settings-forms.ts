import {
  diffOperatorSettings,
  type OperatorSettings,
  type OperatorSettingsOverride,
} from "@hr-automation/domain/settings/types";

// Search uses the same labels and targets as the inputs, never their values.
export const FIELDS = {
  general: {
    workspace: { id: "workspace-location", label: "Workspace folder" },
    timekeeperName: { id: "operator-timekeeper-name", label: "Timekeeper name" },
    jobEndDate: { id: "annual-dates-job-end", label: "Onboarding job end date" },
    failure: { id: "notify-failure", label: "Run failed" },
    awaitingReview: { id: "notify-awaiting-review", label: "OCR review needed" },
  },
  account: {
    autofill: { id: "account-autofill", label: "Autofill UCPath" },
    username: { id: "account-username", label: "UCPath username" },
    password: { id: "account-password", label: "UCPath password" },
    duo: { id: "account-duo", label: "Set up Duo" },
  },
};

/** POST replaces the override document. Update only edited keys so that hidden
 * preferences survive, including explicit defaults within an edited group. */
export function settingsOverride(
  draft: OperatorSettings,
  saved: OperatorSettings,
  previous: OperatorSettingsOverride,
): OperatorSettingsOverride {
  const sparse = diffOperatorSettings(draft);
  const next = { ...previous };
  for (const group of Object.keys(saved) as (keyof OperatorSettings)[]) {
    const original = saved[group] as unknown as Record<string, unknown>;
    const values: Record<string, unknown> | undefined = sparse[group];
    const updated: Record<string, unknown> = { ...previous[group] };
    for (const [key, value] of Object.entries(draft[group])) {
      if (value === original[key]) continue;
      if (values && Object.hasOwn(values, key)) updated[key] = values[key];
      else delete updated[key];
    }
    if (Object.keys(updated).length) Object.assign(next, { [group]: updated });
    else delete next[group];
  }
  if (draft.annualDates.jobEndDate !== saved.annualDates.jobEndDate) {
    next.annualDates = { ...next.annualDates, jobEndDate: draft.annualDates.jobEndDate };
  }
  return next;
}

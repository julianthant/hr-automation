import assert from "node:assert/strict";
import { test } from "vitest";
import { mergeOperatorSettings } from "../../../src/domain/settings/types.js";
import { settingsOverride } from "../../../src/dashboard/components/settings/settings-forms.js";

test("editing one visible field preserves hidden settings including explicit defaults", () => {
  const previous = { features: { debugScreenshots: false, duoWebAuthn: false } };
  const saved = mergeOperatorSettings(previous);
  const draft = structuredClone(saved);
  draft.operator.timekeeperName = "Sample Operator";
  assert.deepEqual(settingsOverride(draft, saved, previous), {
    ...previous, operator: { timekeeperName: "Sample Operator" },
  });
});

test("returning Duo to its default removes only that override", () => {
  const previous = { features: { debugScreenshots: true, duoWebAuthn: false } };
  const saved = mergeOperatorSettings(previous);
  const draft = structuredClone(saved);
  draft.features.duoWebAuthn = true;
  assert.deepEqual(settingsOverride(draft, saved, previous), {
    features: { debugScreenshots: true },
  });
});

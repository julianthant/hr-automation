import { test } from "vitest";
import assert from "node:assert/strict";
import {
  OCR_CANONICAL_STEP_ORDER,
  OCR_RETIRED_STEP_FOLD,
  OCR_LIVE_STEPS,
} from "@hr-automation/domain/ocr-steps";
import { computeOcrPipelineView } from "../../../apps/dashboard/src/components/log-panel/StepPipeline.js";

const ORCHESTRATOR_EMITTED_STEPS = [
  "loading-roster",
  "ocr",
  "person-lookup",
  "awaiting-approval",
] as const;

const RETIRED_STEP_STRINGS = [
  "matching",
  "disambiguating",
  "verification",
] as const;

test("every live orchestrator step is in OCR_CANONICAL_STEP_ORDER", () => {
  for (const step of ORCHESTRATOR_EMITTED_STEPS) {
    assert.ok(
      OCR_CANONICAL_STEP_ORDER.includes(step),
      `Live step "${step}" is NOT in OCR_CANONICAL_STEP_ORDER — StepPipeline will render stuck-at-0`,
    );
  }
});

test("every live orchestrator step is in OCR_LIVE_STEPS", () => {
  for (const step of ORCHESTRATOR_EMITTED_STEPS) {
    assert.ok(
      (OCR_LIVE_STEPS as readonly string[]).includes(step),
      `Live step "${step}" is NOT in OCR_LIVE_STEPS — update packages/domain/src/ocr-steps.ts`,
    );
  }
});

test("every retired step string is in OCR_CANONICAL_STEP_ORDER (for remap positioning)", () => {
  for (const step of RETIRED_STEP_STRINGS) {
    assert.ok(
      OCR_CANONICAL_STEP_ORDER.includes(step),
      `Retired step "${step}" is NOT in OCR_CANONICAL_STEP_ORDER — position-based remap will fail`,
    );
  }
});

test("OCR_RETIRED_STEP_FOLD targets are live steps", () => {
  for (const [from, to] of Object.entries(OCR_RETIRED_STEP_FOLD)) {
    assert.ok(
      (OCR_LIVE_STEPS as readonly string[]).includes(to),
      `Fold target "${to}" (from "${from}") is not a live step — it won't be visible in the pipeline`,
    );
  }
});

test("computeOcrPipelineView handles all live orchestrator steps without stuck-at-0", () => {
  const registeredSteps = [...OCR_LIVE_STEPS];
  for (const step of ORCHESTRATOR_EMITTED_STEPS) {
    const result = computeOcrPipelineView(registeredSteps, step, "running", true);
    const liveStepVisible = result.steps.includes(step);
    const wasRemapped = result.currentStep !== step;
    assert.ok(
      liveStepVisible || !wasRemapped || result.currentStep !== null,
      `Step "${step}" produced a null currentStep in a non-terminal running row — check StepPipeline logic`,
    );
  }
});

test("computeOcrPipelineView handles retired steps via fold or remap", () => {
  const registeredSteps = [...OCR_LIVE_STEPS];
  for (const step of RETIRED_STEP_STRINGS) {
    const result = computeOcrPipelineView(registeredSteps, step, "running", true);
    assert.ok(
      result.currentStep !== step || result.steps.includes(step),
      `Retired step "${step}" was returned as currentStep but is not in the visible steps — StepPipeline will render stuck`,
    );
  }
});

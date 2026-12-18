import { test } from "vitest";
import assert from "node:assert/strict";

import {
  getRunModalConfig,
  resolveTargetWorkflow,
  OCR_PREPARE_SUBMIT_URL,
} from "../../../apps/dashboard/src/lib/run-modal-registry.js";

test("resolveTargetWorkflow sends the target on the OCR-prepare submit path", () => {
  const config = getRunModalConfig("oath-signature");
  assert.ok(config);
  assert.equal(config!.submitUrl({}), OCR_PREPARE_SUBMIT_URL);
  assert.equal(resolveTargetWorkflow(config!, {}), "oath-signature");
});

test("resolveTargetWorkflow suppresses the target on a reupload (non-prepare) path", () => {
  const config = getRunModalConfig("oath-signature");
  assert.ok(config);
  const ctx = { reuploadFor: { sessionId: "s1", previousRunId: "r1" } };
  assert.notEqual(config!.submitUrl(ctx), OCR_PREPARE_SUBMIT_URL);
  assert.equal(resolveTargetWorkflow(config!, ctx), undefined);
});

test("resolveTargetWorkflow suppresses the target for oath-upload upload-only mode", () => {
  const config = getRunModalConfig("oath-upload");
  assert.ok(config);
  const ctx = { oathUploadMode: "upload-only" as const };
  assert.notEqual(config!.submitUrl(ctx), OCR_PREPARE_SUBMIT_URL);
  assert.equal(resolveTargetWorkflow(config!, ctx), undefined);
});

test("resolveTargetWorkflow sends oath-upload as target in full mode", () => {
  const config = getRunModalConfig("oath-upload");
  assert.ok(config);
  const ctx = { oathUploadMode: "full" as const };
  assert.equal(config!.submitUrl(ctx), OCR_PREPARE_SUBMIT_URL);
  assert.equal(resolveTargetWorkflow(config!, ctx), "oath-upload");
});

test("resolveTargetWorkflow returns undefined for a standalone OCR run (no targetWorkflow declared)", () => {
  const config = getRunModalConfig("ocr");
  assert.ok(config);
  assert.equal(config!.submitUrl({}), OCR_PREPARE_SUBMIT_URL);
  assert.equal(resolveTargetWorkflow(config!, {}), undefined);
});

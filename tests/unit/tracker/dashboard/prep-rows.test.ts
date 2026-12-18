import { test } from "vitest";
import assert from "node:assert/strict";

import {
  isDelegatedOcrAwaitingApprovalEntry,
  isOcrAwaitingApprovalEntry,
} from "@hr-automation/domain/prep-rows";

test("isDelegatedOcrAwaitingApprovalEntry is true only for delegated OCR rows", () => {
  const standalone: Parameters<typeof isDelegatedOcrAwaitingApprovalEntry>[0] = {
    workflow: "ocr",
    status: "running",
    step: "awaiting-approval",
  };
  assert.equal(isOcrAwaitingApprovalEntry(standalone), true);
  assert.equal(isDelegatedOcrAwaitingApprovalEntry(standalone), false);

  const delegated: typeof standalone = {
    ...standalone,
    parentRunId: "upload-parent-run",
  };
  assert.equal(isOcrAwaitingApprovalEntry(delegated), true);
  assert.equal(isDelegatedOcrAwaitingApprovalEntry(delegated), true);
});

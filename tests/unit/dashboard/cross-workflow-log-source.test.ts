import { describe, it } from "vitest";
import assert from "node:assert/strict";

import { deriveTrackerFallbackLog } from "../../../apps/dashboard/src/components/log-panel/log-fallback.js";
import type { TrackerEntry } from "../../../apps/dashboard/src/components/shared/types.js";

function resolveLogSourceWorkflow(
  entry: TrackerEntry | null,
  topbarWorkflow: string,
): string {
  return entry?.workflow ?? topbarWorkflow;
}

describe("cross-workflow log-source resolution", () => {
  it("uses the entry's own workflow when it differs from the topbar workflow", () => {
    const entry: TrackerEntry = {
      workflow: "active-check",
      id: "99999999",
      runId: "active-check-child#1",
      status: "done",
      timestamp: "2026-05-06T00:00:00.000Z",
    };

    const logSource = resolveLogSourceWorkflow(entry, "oath-upload");

    assert.equal(logSource, "active-check");
  });

  it("falls back to topbar workflow when entry is null (skeleton state)", () => {
    const logSource = resolveLogSourceWorkflow(null, "oath-upload");
    assert.equal(logSource, "oath-upload");
  });

  it("returns topbar workflow when entry.workflow is undefined (legacy rows without explicit workflow field)", () => {
    const entry = {
      id: "some-id",
      runId: "some-id#1",
      status: "done",
      timestamp: "2026-05-06T00:00:00.000Z",
    } as TrackerEntry;

    const logSource = resolveLogSourceWorkflow(entry, "onboarding");
    assert.equal(logSource, "onboarding");
  });

  it("deriveTrackerFallbackLog preserves entry.workflow for cross-workflow child entries", () => {
    const childEntry: TrackerEntry = {
      workflow: "active-check",
      id: "99999999",
      runId: "active-check-child#1",
      status: "failed",
      step: "active-check",
      error: "employee not active",
      timestamp: "2026-05-06T00:00:01.000Z",
    };

    const fallback = deriveTrackerFallbackLog(childEntry, "active-check-child#1");

    assert.ok(fallback, "expected a non-null fallback log");
    assert.equal(
      fallback.workflow,
      "active-check",
      "fallback log must carry the child entry's workflow, not the topbar workflow",
    );
    assert.equal(fallback.itemId, "99999999");
    assert.equal(fallback.level, "error");
    assert.match(fallback.message, /employee not active/);
  });

  it("OCR child row surfacing in oath-upload queue uses correct log source", () => {
    const ocrChildEntry: TrackerEntry = {
      workflow: "ocr",
      id: "prep-a3f1",
      runId: "prep-a3f1#1",
      parentRunId: "oath-upload-main#1",
      status: "done",
      timestamp: "2026-05-06T01:00:00.000Z",
    };

    const topbarWorkflow = "oath-upload";
    const logSource = resolveLogSourceWorkflow(ocrChildEntry, topbarWorkflow);

    assert.equal(
      logSource,
      "ocr",
      "OCR child row's log source must be 'ocr', not 'oath-upload'",
    );
  });
});

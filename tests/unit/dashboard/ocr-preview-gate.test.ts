import { describe, it } from "vitest";
import assert from "node:assert/strict";

import {
  derivePreviewApprovalGate,
  type PreviewPageStatus,
} from "../../../apps/dashboard/src/components/ocr/preview-gate.js";

describe("derivePreviewApprovalGate", () => {
  it("hides approval until every required source page preview has loaded", () => {
    const gate = derivePreviewApprovalGate({
      requiredPages: [1, 2],
      previewStatusByPage: {
        1: "ok",
        2: "loading",
      },
      selectedCount: 2,
    });

    assert.equal(gate.approveVisible, false);
    assert.equal(gate.blocked, true);
    assert.match(gate.reason, /Review source preview/);
    assert.deepEqual(gate.pendingPages, [2]);
  });

  it("blocks approval with an actionable error when a source preview fails", () => {
    const gate = derivePreviewApprovalGate({
      requiredPages: [1, 2],
      previewStatusByPage: {
        1: "ok",
        2: "error",
      },
      selectedCount: 1,
    });

    assert.equal(gate.approveVisible, false);
    assert.equal(gate.blocked, true);
    assert.match(gate.reason, /Preview failed for page 2/);
    assert.deepEqual(gate.failedPages, [2]);
  });

  it("shows approval only after preview pages are loaded and at least one record is selected", () => {
    const previewStatusByPage: Record<number, PreviewPageStatus> = {
      1: "ok",
      2: "ok",
    };

    const gate = derivePreviewApprovalGate({
      requiredPages: [1, 2],
      previewStatusByPage,
      selectedCount: 1,
    });

    assert.equal(gate.approveVisible, true);
    assert.equal(gate.blocked, false);
    assert.equal(gate.reason, "");
  });

  it("blocks approval when no records are selected (selectedCount=0)", () => {
    const gate = derivePreviewApprovalGate({
      requiredPages: [1, 2],
      previewStatusByPage: { 1: "ok", 2: "ok" },
      selectedCount: 0,
    });

    assert.equal(gate.approveVisible, false);
    assert.equal(gate.blocked, true);
    assert.match(gate.reason, /Select at least one/);
  });

  it("blocks approval when selectedCount is negative", () => {
    const gate = derivePreviewApprovalGate({
      requiredPages: [1],
      previewStatusByPage: { 1: "ok" },
      selectedCount: -1,
    });

    assert.equal(gate.approveVisible, false);
    assert.equal(gate.blocked, true);
    assert.match(gate.reason, /Select at least one/);
  });

  it("blocks approval when requiredPages is empty (source preview not available)", () => {
    const gate = derivePreviewApprovalGate({
      requiredPages: [],
      previewStatusByPage: {},
      selectedCount: 1,
    });

    assert.equal(gate.approveVisible, false);
    assert.equal(gate.blocked, true);
    assert.match(gate.reason, /Source preview is not available/);
    assert.equal(gate.totalCount, 0);
    assert.deepEqual(gate.pendingPages, []);
    assert.deepEqual(gate.failedPages, []);
  });

  it("never treats proof for one page as proof for a missing or invalid page", () => {
    for (const page of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      const gate = derivePreviewApprovalGate({
        requiredPages: [1, page],
        previewStatusByPage: { 1: "ok", [page]: "ok" },
        selectedCount: 1,
      });
      assert.equal(gate.blocked, true);
      assert.equal(gate.approveVisible, false);
    }
  });

  it("rejects out-of-range proof when a page total exists and permits a lone later page in older records", () => {
    const review = (sourcePageCount?: number) => derivePreviewApprovalGate({
      requiredPages: [4], previewStatusByPage: { 4: "ok" }, selectedCount: 1, sourcePageCount,
    });
    assert.equal(review(3).blocked, true);
    assert.equal(review(0).blocked, true);
    assert.equal(review(4).approveVisible, true);
    assert.equal(review().approveVisible, true);
  });

  it("counts shared proof once and preserves the order of outstanding page numbers", () => {
    const gate = derivePreviewApprovalGate({
      requiredPages: [8, 3, 1, 3],
      previewStatusByPage: { 1: "ok" },
      selectedCount: 2,
    });
    assert.equal(gate.totalCount, 3);
    assert.deepEqual(gate.pendingPages, [3, 8]);
  });

  it("includes loaded/total count in reason when pages are still loading", () => {
    const gate = derivePreviewApprovalGate({
      requiredPages: [1, 2, 3],
      previewStatusByPage: { 1: "ok", 2: "loading", 3: "loading" },
      selectedCount: 1,
    });

    assert.equal(gate.blocked, true);
    assert.match(gate.reason, /1\/3 page/);
    assert.deepEqual(gate.pendingPages, [2, 3]);
    assert.equal(gate.loadedCount, 1);
    assert.equal(gate.totalCount, 3);
  });

  it("lists all failed page numbers in the reason string", () => {
    const gate = derivePreviewApprovalGate({
      requiredPages: [1, 2, 3],
      previewStatusByPage: { 1: "error", 2: "ok", 3: "error" },
      selectedCount: 2,
    });

    assert.equal(gate.blocked, true);
    assert.match(gate.reason, /Preview failed for page/);
    assert.deepEqual(gate.failedPages, [1, 3]);
  });
});

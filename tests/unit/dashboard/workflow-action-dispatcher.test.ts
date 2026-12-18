import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";

import {
  buildBulkWorkflowActionRequest,
  buildWorkflowActionRequest,
} from "../../../apps/dashboard/src/components/hooks/useWorkflowActionDispatcher.js";
import type { WorkflowActionDescriptor } from "@hr-automation/domain/workflow-runtime/types";

const treeCancelAction: WorkflowActionDescriptor = {
  kind: "cancel",
  scope: "tree",
  source: "queue-panel",
  label: "Cancel workflow tree",
  targets: [{ workflowId: "oath-upload", id: "oath-parent", runId: "parent-run" }],
  enabled: true,
};

describe("buildWorkflowActionRequest", () => {
  it("builds retry row requests from resolved targets and parent batch context", () => {
    assert.deepEqual(
      buildWorkflowActionRequest({
        transport: "retry",
        kind: "retry",
        action: {
          kind: "retry",
          scope: "row",
          source: "queue-panel",
          label: "Retry",
          targets: [{ workflowId: "eid-lookup", id: "employee-id", runId: "run-2", date: "2026-05-21" }],
          enabled: true,
        },
        fallbackTarget: { workflowId: "ignored", id: "ignored", runId: "ignored", date: "ignored" },
        parentRunId: "batch",
      }),
      {
        path: "/api/retry",
        body: {
          workflow: "eid-lookup",
          id: "employee-id",
          runId: "run-2",
          date: "2026-05-21",
          parentRunId: "batch",
        },
      },
    );
  });

  it("builds delete-entry requests from fallback target data when descriptors are absent", () => {
    assert.deepEqual(
      buildWorkflowActionRequest({
        transport: "delete-entry",
        kind: "delete",
        fallbackTarget: {
          workflowId: "onboarding",
          id: "person@example.edu",
          runId: "run-1",
          date: "2026-05-20",
        },
      }),
      {
        path: "/api/delete-entry",
        body: {
          workflow: "onboarding",
          id: "person@example.edu",
          runId: "run-1",
          date: "2026-05-20",
        },
      },
    );
  });

  it("carries descriptor cancel scope on cancel-queued row requests", () => {
    // Contract 5: cancel-queued is the single cancel transport now; the
    // legacy force-stop transport collapsed into it because the kernel's
    // per-run AbortController + Page proxy makes cancel propagate into
    // in-flight Playwright work within ms.
    assert.deepEqual(
      buildWorkflowActionRequest({
        transport: "cancel-queued",
        kind: "cancel",
        action: treeCancelAction,
        fallbackTarget: { workflowId: "oath-upload", id: "oath-parent", runId: "parent-run" },
      }),
      {
        path: "/api/cancel-queued",
        body: {
          workflow: "oath-upload",
          id: "oath-parent",
          runId: "parent-run",
          scope: "tree",
        },
      },
    );
  });

  it("carries OCR discard context on central cancel requests", () => {
    assert.deepEqual(
      buildWorkflowActionRequest({
        transport: "cancel-queued",
        kind: "cancel",
        fallbackTarget: { workflowId: "oath-upload", id: "oath-parent", runId: "ocr-run" },
        parentRunId: "parent-run",
        ocrSessionId: "ocr-session",
        parentWorkflow: "oath-upload",
        parentItemId: "oath-parent",
        formType: "oath-signature",
        reason: "Cancelled from oath-upload queue",
      }),
      {
        path: "/api/cancel-queued",
        body: {
          workflow: "oath-upload",
          id: "oath-parent",
          runId: "ocr-run",
          ocrSessionId: "ocr-session",
          parentWorkflow: "oath-upload",
          parentRunId: "parent-run",
          parentItemId: "oath-parent",
          formType: "oath-signature",
          reason: "Cancelled from oath-upload queue",
        },
      },
    );
  });
});

describe("buildBulkWorkflowActionRequest", () => {
  it("builds operation-view visible-view retry requests with per-target workflow ids", () => {
    assert.deepEqual(
      buildBulkWorkflowActionRequest({
        transport: "retry-bulk",
        kind: "retry",
        workflow: "oath-upload",
        date: "2026-05-21",
        parentRunId: "batch",
        action: {
          kind: "retry",
          scope: "group",
          source: "queue-panel",
          label: "Retry",
          targets: [],
          enabled: true,
        },
        source: "operation-view",
        scope: "visible-view",
        items: [
          { workflowId: "eid-lookup", id: "employee-id", runId: "eid-run" },
          { workflowId: "active-check", id: "employee-id", runId: "active-run" },
        ],
      }),
      {
        path: "/api/retry-bulk",
        body: {
          workflow: "oath-upload",
          date: "2026-05-21",
          parentRunId: "batch",
          source: "operation-view",
          scope: "visible-view",
          items: [
            { workflowId: "eid-lookup", id: "employee-id", runId: "eid-run" },
            { workflowId: "active-check", id: "employee-id", runId: "active-run" },
          ],
        },
      },
    );
  });

  it("builds operation-view visible-view delete requests with per-target workflow ids", () => {
    assert.deepEqual(
      buildBulkWorkflowActionRequest({
        transport: "delete-bulk",
        kind: "delete",
        workflow: "oath-upload",
        date: "2026-05-21",
        source: "operation-view",
        scope: "visible-view",
        items: [
          { workflowId: "oath-signature", id: privateValue("id:dfa73f9264a72c07"), runId: "signature-run" },
        ],
      }),
      {
        path: "/api/delete-bulk",
        body: {
          workflow: "oath-upload",
          date: "2026-05-21",
          source: "operation-view",
          scope: "visible-view",
          items: [
            { workflowId: "oath-signature", id: privateValue("id:dfa73f9264a72c07"), runId: "signature-run" },
          ],
        },
      },
    );
  });
});

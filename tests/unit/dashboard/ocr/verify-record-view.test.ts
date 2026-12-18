import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { VerifyRecordView } from "../../../../apps/dashboard/src/components/ocr/VerifyRecordView.js";
import type { VerifyPreviewRecord } from "../../../../apps/dashboard/src/components/ocr/types.js";
import {
  deriveLookupInProgress,
  deriveOcrRecordLookupTracker,
  type OcrRecordLookupTracker,
} from "../../../../apps/dashboard/src/components/ocr/lookup-status.js";
import type { TaskDependencyChild } from "../../../../apps/dashboard/src/components/hooks/useTaskDependencies.js";

(globalThis as typeof globalThis & { React: typeof React }).React = React;

function verifyRecord(checks: VerifyPreviewRecord["checks"]): VerifyPreviewRecord {
  return {
    formKind: "oath",
    sourcePage: 1,
    printedName: privateValue("name:17a6fb0c3906628f"),
    employeeId: privateValue("id:dfa73f9264a72c07"),
    name: privateValue("name:17a6fb0c3906628f"),
    paperEmploymentDate: "06/01/2026",
    paperDateSigned: "06/02/2026",
    employeeSigned: true,
    officerSigned: true,
    matchState: "lookup-running",
    selected: true,
    warnings: [],
    checks,
  };
}

function personLookupChild(status: string): TaskDependencyChild {
  return {
    workflow: "person-lookup",
    itemId: "ocr-verify-run-r0",
    runId: "child-run",
    status,
    metadata: { recordIndex: 0, lookupKind: "verify" },
    traceId: "ou-101010-abcd",
  };
}

describe("VerifyRecordView lookup loading text", () => {
  it("shows lookup progress instead of not found for lookup-backed missing checks", () => {
    const lookupTracker: OcrRecordLookupTracker = {
      phase: "running",
      label: "Person lookup running",
      traceId: "ou-101010-abcd",
      inProgress: true,
      enrichmentInProgress: true,
    };

    const html = renderToStaticMarkup(
      React.createElement(VerifyRecordView, {
        record: verifyRecord([
          {
            key: "activeStatus",
            label: "Active Status",
            onPaper: false,
            paperValue: null,
            foundValue: null,
            source: "ucpath",
            status: "missing",
          },
        ]),
        lookupTracker,
      }),
    );

    assert.match(html, /Person lookup running/);
    assert.doesNotMatch(html, /not found/i);
  });

  it("shows in-progress for officialSigner during initial verify enrichment", () => {
    const lookupTracker = deriveOcrRecordLookupTracker({
      record: verifyRecord([
        {
          key: "officialSigner",
          label: "Authorized Official Signer",
          onPaper: false,
          paperValue: null,
          foundValue: null,
          source: "i9",
          status: "missing",
        },
      ]),
      originalIndex: 0,
      entryStatus: "running",
      entryStep: "person-lookup",
      dependencyChildren: [personLookupChild("done")],
    });

    assert.equal(deriveLookupInProgress(lookupTracker, "officialSigner"), true);

    const html = renderToStaticMarkup(
      React.createElement(VerifyRecordView, {
        record: verifyRecord([
          {
            key: "officialSigner",
            label: "Authorized Official Signer",
            onPaper: false,
            paperValue: null,
            foundValue: null,
            source: "i9",
            status: "missing",
          },
        ]),
        lookupTracker,
      }),
    );

    assert.match(html, /I-9 lookup running/);
    assert.doesNotMatch(html, /Person lookup completed/);
    assert.doesNotMatch(html, /not found/i);
  });

  it("shows not found for officialSigner after enrichment completes", () => {
    const lookupTracker = deriveOcrRecordLookupTracker({
      record: verifyRecord([
        {
          key: "officialSigner",
          label: "Authorized Official Signer",
          onPaper: false,
          paperValue: null,
          foundValue: null,
          source: "i9",
          status: "missing",
        },
      ]),
      originalIndex: 0,
      entryStatus: "done",
      entryStep: "person-lookup",
      dependencyChildren: [personLookupChild("done")],
    });

    assert.equal(deriveLookupInProgress(lookupTracker, "officialSigner"), false);

    const html = renderToStaticMarkup(
      React.createElement(VerifyRecordView, {
        record: verifyRecord([
          {
            key: "officialSigner",
            label: "Authorized Official Signer",
            onPaper: false,
            paperValue: null,
            foundValue: null,
            source: "i9",
            status: "missing",
          },
        ]),
        lookupTracker,
      }),
    );

    assert.match(html, /not found/i);
    assert.doesNotMatch(html, /Person lookup/);
  });

  it("uses lookup styling instead of failure styling while a missing check is still looking up", () => {
    const lookupTracker: OcrRecordLookupTracker = {
      phase: "pending",
      label: "Person lookup pending",
      traceId: "vf-101010-abcd",
      inProgress: true,
      enrichmentInProgress: true,
      person: {
        phase: "pending",
        label: "Person lookup pending",
        traceId: "vf-101010-abcd",
        inProgress: true,
      },
    };

    const html = renderToStaticMarkup(
      React.createElement(VerifyRecordView, {
        record: verifyRecord([
          {
            key: "activeStatus",
            label: "Active Status",
            onPaper: false,
            paperValue: null,
            foundValue: null,
            source: "ucpath",
            status: "missing",
          },
        ]),
        lookupTracker,
      }),
    );

    assert.match(html, /text-info/);
    assert.doesNotMatch(html, /text-destructive/);
  });
});

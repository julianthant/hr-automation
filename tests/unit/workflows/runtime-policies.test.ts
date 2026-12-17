import { describe, it } from "vitest";
import assert from "node:assert/strict";

import { personLookupWorkflow } from "@hr-automation/workflows/person-lookup/workflow";
import { crmDocDownloadWorkflow } from "@hr-automation/workflows/crm-doc-download/workflow";
import { emergencyContactWorkflow } from "@hr-automation/workflows/emergency-contact/workflow";
import { oathSignatureWorkflow } from "@hr-automation/workflows/oath-signature/workflow";
import { oathUploadWorkflow } from "@hr-automation/workflows/oath-upload/workflow";
import { ocrWorkflow } from "@hr-automation/workflows/ocr/workflow";
import { onboardingWorkflow } from "@hr-automation/workflows/onboarding/workflow";
import { kronosReportsWorkflow } from "@hr-automation/workflows/old-kronos-reports/workflow";
import { separationsWorkflow } from "@hr-automation/workflows/separations/workflow";
import { sharepointDownloadWorkflow } from "@hr-automation/workflows/sharepoint-download/workflow";
import { workStudyWorkflow } from "@hr-automation/workflows/work-study/workflow";
import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "@hr-automation/domain/workflow-runtime/default-policy";

const ALL_WORKFLOWS = [
  ["person-lookup", personLookupWorkflow],
  ["crm-doc-download", crmDocDownloadWorkflow],
  ["emergency-contact", emergencyContactWorkflow],
  ["oath-signature", oathSignatureWorkflow],
  ["oath-upload", oathUploadWorkflow],
  ["ocr", ocrWorkflow],
  ["onboarding", onboardingWorkflow],
  ["old-kronos-reports", kronosReportsWorkflow],
  ["separations", separationsWorkflow],
  ["sharepoint-download", sharepointDownloadWorkflow],
  ["work-study", workStudyWorkflow],
] as const;

describe("workflow runtime policies", () => {
  for (const [name, workflow] of ALL_WORKFLOWS) {
    it(`${name} registers runtimePolicy metadata`, () => {
      assert.ok(workflow.metadata.runtimePolicy, `${name} missing runtimePolicy`);
    });
  }

  it("registers OCR file-scope preview rules", () => {
    const policy = ocrWorkflow.metadata.runtimePolicy;
    assert.equal(policy?.preview?.rowTypeLabelSuffix, "Preview");
    assert.equal(policy?.preview?.alwaysAvailable, true);
  });

  it("registers Oath Signature person member rules (EID-only — no PDF prep row)", () => {
    const policy = oathSignatureWorkflow.metadata.runtimePolicy;
    // PDF variant removed 2026-06-02 — no prepRow. Signer rows fanned out from
    // OCR keep the person member title.
    assert.equal(policy?.prepRow, undefined);
    assert.equal(policy?.memberRow?.titleSource, "person");
    assert.equal(policy?.rowActions.find((action) => action.kind === "cancel")?.scope, "row");
  });

  it("registers Oath Upload row cancel and inherits default policy", () => {
    const policy = oathUploadWorkflow.metadata.runtimePolicy;
    // No children nest under oath-upload — the OCR + signature batch lives in
    // the oath-signature tab. oath-upload just polls.
    assert.equal(policy?.delegation?.rootRowPersistsThroughChildren, undefined);
    assert.equal(policy?.delegation?.failedChildBlocksParent, undefined);
    // subtitleTemplate was removed — oath-upload uses the standard trace-id subtitle.
    assert.equal(policy?.subtitleTemplate, undefined);
    // Cancel is TREE-scoped: the born-at-upload ticket owns a delegated OCR
    // prep that must unwind with it (E2E-010).
    assert.equal(policy?.rowActions.find((action) => action.kind === "cancel")?.scope, "tree");
  });

  it("registers Emergency Contact OCR-prep and member-row rules", () => {
    const policy = emergencyContactWorkflow.metadata.runtimePolicy;
    assert.equal(policy?.prepRow?.titleSource, "pdf-original-name");
    assert.equal(policy?.memberRow?.titleSource, "person");
  });

  it("standard workflows do not override rowActions", () => {
    for (const [name, workflow] of ALL_WORKFLOWS) {
      if (name === "ocr" || name === "oath-upload" || name === "oath-signature" || name === "emergency-contact") {
        continue;
      }
      const policy = workflow.metadata.runtimePolicy!;
      assert.deepEqual(
        policy.rowActions,
        DEFAULT_WORKFLOW_RUNTIME_POLICY.rowActions,
        `${name} should inherit the default rowActions, not declare a custom set`,
      );
    }
  });
});

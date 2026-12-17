import type { RegisteredWorkflow } from "@hr-automation/runtime/kernel/types";

export type AnyRegisteredWorkflow = RegisteredWorkflow<unknown, readonly string[]>;

export const loadPersonLookup = () => import("./definitions/person-lookup/index.js");
export const loadI9Lookup = () => import("./definitions/i9-lookup/index.js");

export const WORKFLOW_LOADERS: Record<string, () => Promise<AnyRegisteredWorkflow>> = {
  "comp-update": async () => {
    const mod = await import("./definitions/comp-update/index.js");
    return mod.compUpdateWorkflow as unknown as AnyRegisteredWorkflow;
  },
  separations: async () => {
    const mod = await import("./definitions/separations/index.js");
    return mod.separationsWorkflow as unknown as AnyRegisteredWorkflow;
  },
  // I-9 Check — the search-only sibling of separations (category
  // "Separations"): one UCPath browser, fanned out per person by the
  // "Run I-9 Check" upload's OCR completion.
  "i9-check": async () => {
    const mod = await import("./definitions/i9-check/index.js");
    return mod.i9CheckWorkflow as unknown as AnyRegisteredWorkflow;
  },
  "work-study": async () => {
    const mod = await import("./definitions/work-study/index.js");
    return mod.workStudyWorkflow as unknown as AnyRegisteredWorkflow;
  },
  "salary-cost-transfer": async () => {
    const mod = await import("./definitions/salary-cost-transfer/index.js");
    return mod.salaryCostTransferWorkflow as unknown as AnyRegisteredWorkflow;
  },
  // Person Lookup (UCPath + CRM) resolves an employee by name or EID and
  // derives active / HDH status. Merges the former EID Lookup + Active Check.
  "person-lookup": async () => {
    const mod = await loadPersonLookup();
    return mod.personLookupWorkflow as unknown as AnyRegisteredWorkflow;
  },
  "process-eid": async () => {
    const mod = await import("./definitions/process-eid/index.js");
    return mod.processEidWorkflow as unknown as AnyRegisteredWorkflow;
  },
  onboarding: async () => {
    const mod = await import("./definitions/onboarding/index.js");
    return mod.onboardingWorkflow as unknown as AnyRegisteredWorkflow;
  },
  "crm-doc-download": async () => {
    const mod = await import("./definitions/crm-doc-download/index.js");
    return mod.crmDocDownloadWorkflow as unknown as AnyRegisteredWorkflow;
  },
  "oath-signature": async () => {
    const mod = await import("./definitions/oath-signature/index.js");
    return mod.oathSignatureWorkflow as unknown as AnyRegisteredWorkflow;
  },
  "emergency-contact": async () => {
    const mod = await import("./definitions/emergency-contact/index.js");
    return mod.emergencyContactWorkflow as unknown as AnyRegisteredWorkflow;
  },
  "oath-upload": async () => {
    const mod = await import("./definitions/oath-upload/index.js");
    return mod.oathUploadWorkflow as unknown as AnyRegisteredWorkflow;
  },
  // OnBase imports HR documents one-per-person. Fanned out from OCR approval as
  // operation-member rows; no typed dashboard start surface (upload run only).
  onbase: async () => {
    const mod = await import("./definitions/onbase/index.js");
    return mod.onbaseWorkflow as unknown as AnyRegisteredWorkflow;
  },
  // I9 Lookup resolves who signed Section 2 of an employee's I-9 form.
  // Delegated-only subworkflow — no dashboard start surface.
  "i9-lookup": async () => {
    const mod = await loadI9Lookup();
    return mod.i9LookupWorkflow as unknown as AnyRegisteredWorkflow;
  },
  "kronos-pay-rule": async () => {
    const mod = await import("./definitions/kronos-pay-rule/index.js");
    return mod.kronosPayRuleWorkflow as unknown as AnyRegisteredWorkflow;
  },
};

export async function loadWorkflow(name: string): Promise<AnyRegisteredWorkflow | null> {
  const loader = WORKFLOW_LOADERS[name];
  if (!loader) return null;
  const wf = await loader();
  if (process.env.HRAUTO_E2E_STUBS === "1") {
    const { maybeWrapE2EStub } = await import("./e2e/stub-workflows.js");
    return maybeWrapE2EStub(name, wf);
  }
  return wf;
}

export function listWorkflowNames(): string[] {
  return Object.keys(WORKFLOW_LOADERS);
}

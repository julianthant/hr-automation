import type { WorkflowStatusExtensions } from "./queue-row-status.js";

export const IDENTITY_APPROVAL_PENDING_STATUS = "Awaiting EID Approval";

export interface IdentityApprovalCandidate {
  eid: string;
  name: string;
  department?: string;
  payrollTitle?: string;
}

export interface IdentityApprovalPauseInput {
  original: IdentityApprovalCandidate & {
    found: boolean;
  };
  proposed: IdentityApprovalCandidate;
  statusLabel?: string;
}

export function buildIdentityApprovalPauseData(
  input: IdentityApprovalPauseInput,
): Record<string, string> {
  const { original, proposed } = input;
  return {
    eidApproval: "pending",
    status: input.statusLabel ?? IDENTITY_APPROVAL_PENDING_STATUS,
    originalEid: original.eid,
    originalEidName: original.found ? original.name : "",
    originalEidDepartment: original.department ?? "",
    originalEidPayrollTitle: original.payrollTitle ?? "",
    originalEidFound: String(original.found),
    proposedEid: proposed.eid,
    proposedEidName: proposed.name,
    proposedEidDepartment: proposed.department ?? "",
    proposedEidPayrollTitle: proposed.payrollTitle ?? "",
  };
}

export function identityApprovalState(entry: { data?: Record<string, string> }): string {
  return typeof entry.data?.eidApproval === "string" ? entry.data.eidApproval : "";
}

export const identityApprovalStatusExtensions: WorkflowStatusExtensions = {
  derivedStatus: (entry) => {
    const state = identityApprovalState(entry);
    if (state === "pending") return "awaitingApproval";
    if (state === "dismissed") return "dismissed";
    return null;
  },
};

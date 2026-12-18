import {
  buildApproveEidHandler,
  buildDismissEidHandler,
  type EidApprovalResult,
} from "./eid-approval.js";

const WORKFLOW = "separations";

export interface ApproveSeparationEidRequest {
  id: string;
  runId?: string;
  eid: string;
  date?: string;
}

export interface DismissSeparationEidRequest {
  id: string;
  runId?: string;
  date?: string;
}

export type SeparationEidApprovalResult = EidApprovalResult;

export function buildApproveSeparationEidHandler(dir: string) {
  const approve = buildApproveEidHandler(dir);
  return (req: ApproveSeparationEidRequest): Promise<SeparationEidApprovalResult> =>
    approve({ ...req, workflow: WORKFLOW });
}

export function buildDismissSeparationEidHandler(dir: string) {
  const dismiss = buildDismissEidHandler(dir);
  return (req: DismissSeparationEidRequest): Promise<SeparationEidApprovalResult> =>
    dismiss({ ...req, workflow: WORKFLOW });
}

import {
  identityApprovalState,
  identityApprovalStatusExtensions,
} from "./identity-approval.js";
import { i9CheckResultTag } from "./i9-check-status.js";
import type { WorkflowStatusExtensions } from "./queue-row-status.js";

export const separationEidApprovalState = identityApprovalState;

export { i9CheckResultTag };

export const separationsStatusExtensions: WorkflowStatusExtensions = {
  derivedStatus: identityApprovalStatusExtensions.derivedStatus,
  secondaryTag: (entry) => i9CheckResultTag(entry),
};

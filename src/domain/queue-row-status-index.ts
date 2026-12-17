/**
 * Static registration of every workflow's queue-row status extensions for the
 * **client** path.
 *
 * The dashboard (`EntryItem`) resolves status via `resolveQueueRowStatus`, which
 * reads the registry in `queue-row-status.ts`. That registry is normally
 * populated server-side by `defineWorkflow`, but `defineWorkflow` never runs in
 * the queue-panel bundle (it would pull every `src/workflows/*` module in). So
 * the client imports THIS index instead, which registers the same rule objects
 * directly. The rule objects live in the domain / tracker-dashboard layers
 * (client-bundle-safe — they import only the existing pure predicates), so no
 * `src/workflows/*` module reaches the bundle.
 *
 * Adding a workflow status extension means: define the rule object in a
 * client-safe module, declare it as `statusExtensions` on the workflow's
 * `defineWorkflow`, AND register it here so the client sees it too.
 */
import { registerWorkflowStatusExtensions } from "@hr-automation/domain/queue-row-status";
import { personLookupStatusExtensions } from "@hr-automation/domain/person-lookup-status";
import { separationsStatusExtensions } from "@hr-automation/domain/separations-status";
import { i9CheckStatusExtensions } from "@hr-automation/domain/i9-check-status";
import { identityApprovalStatusExtensions } from "@hr-automation/domain/identity-approval";
import { oathSignatureStatusExtensions } from "@hr-automation/domain/oath-signature-status";
import { processEidStatusExtensions } from "@hr-automation/domain/process-eid-status";
import { ocrStatusExtensions } from "@hr-automation/domain/ocr-status";

registerWorkflowStatusExtensions("person-lookup", personLookupStatusExtensions);
registerWorkflowStatusExtensions("separations", separationsStatusExtensions);
registerWorkflowStatusExtensions("i9-check", i9CheckStatusExtensions);
// Onboarding shares the identity-approval gate (CRM record vs UCPath
// person-search match) — same derived awaitingApproval/dismissed badge.
registerWorkflowStatusExtensions("onboarding", identityApprovalStatusExtensions);
registerWorkflowStatusExtensions("oath-signature", oathSignatureStatusExtensions);
registerWorkflowStatusExtensions("process-eid", processEidStatusExtensions);
registerWorkflowStatusExtensions("ocr", ocrStatusExtensions);

import { registerWorkflowStatusExtensions } from "./queue-row-status.js";
import { personLookupStatusExtensions } from "./person-lookup-status.js";
import { separationsStatusExtensions } from "./separations-status.js";
import { i9CheckStatusExtensions } from "./i9-check-status.js";
import { identityApprovalStatusExtensions } from "./identity-approval.js";
import { oathSignatureStatusExtensions } from "./oath-signature-status.js";
import { processEidStatusExtensions } from "./process-eid-status.js";
import { ocrStatusExtensions } from "./ocr-status.js";

registerWorkflowStatusExtensions("person-lookup", personLookupStatusExtensions);
registerWorkflowStatusExtensions("separations", separationsStatusExtensions);
registerWorkflowStatusExtensions("i9-check", i9CheckStatusExtensions);
registerWorkflowStatusExtensions("onboarding", identityApprovalStatusExtensions);
registerWorkflowStatusExtensions("oath-signature", oathSignatureStatusExtensions);
registerWorkflowStatusExtensions("process-eid", processEidStatusExtensions);
registerWorkflowStatusExtensions("ocr", ocrStatusExtensions);

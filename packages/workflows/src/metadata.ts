import { getAll as getAllRegisteredWorkflows } from "@hr-automation/runtime/kernel/registry";
import type { WorkflowMetadata } from "@hr-automation/runtime/kernel/types";

// Dashboard metadata is populated by defineWorkflow() side effects at module
// load. Daemon-capable workflows are otherwise lazy-loaded only when enqueued,
// so import their barrels here to make /api/workflow-definitions complete at
// dashboard startup.
import "./definitions/comp-update/index.js";
import "./definitions/crm-doc-download/index.js";
import "./definitions/emergency-contact/index.js";
import "./definitions/oath-signature/index.js";
import "./definitions/oath-upload/index.js";
import "./definitions/onbase/index.js";
import "./definitions/onboarding/index.js";
import "./definitions/ocr/index.js";
import "./definitions/person-lookup/index.js";
import "./definitions/process-eid/index.js";
import "./definitions/separations/index.js";
import "./definitions/i9-check/index.js";
import "./definitions/sharepoint-download/index.js";
import "./definitions/work-study/index.js";
import "./definitions/salary-cost-transfer/index.js";
import "./definitions/kronos-pay-rule/index.js";
import "./definitions/i9-lookup/index.js";

export function buildWorkflowsHandler(): () => WorkflowMetadata[] {
  return () => getAllRegisteredWorkflows();
}

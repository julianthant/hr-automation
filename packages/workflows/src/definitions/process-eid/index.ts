export {
  deriveProcessEidResult,
  handleProcessEid,
  processEidWorkflow,
  runProcessEid,
} from "./workflow.js";
export type { ProcessEidResult } from "./workflow.js";
export {
  ProcessEidInputSchema,
  ProcessEidPersonInputSchema,
  ProcessEidSheetInputSchema,
  processEidSheetLabel,
} from "@hr-automation/contracts/inputs/process-eid";
export {
  processEidNameMismatchMessage,
  verifyUcpathTransactionName,
} from "./name-match.js";
export type { ProcessEidNameVerdict } from "./name-match.js";
export type {
  ProcessEidInput,
  ProcessEidPersonInput,
  ProcessEidSheetInput,
} from "@hr-automation/contracts/inputs/process-eid";

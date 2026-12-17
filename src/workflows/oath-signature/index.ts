export { OathSignatureInputSchema } from "@hr-automation/contracts/inputs/oath-signature";
export type { OathSignatureInput, OathSignerInput } from "@hr-automation/contracts/inputs/oath-signature";
export { buildOathSignaturePlan } from "./enter.js";
export type { OathSignatureContext } from "./enter.js";
export {
  runOathSignature,
  runOathSignatureCli,
  oathSignatureWorkflow,
} from "./workflow.js";

export {
  oathOcrFormSpec,
  OathRosterOcrRecordSchema,
  OathOcrOutputSchema,
  OathPreviewRecordSchema,
  normalizeOathDate,
  buildOathSignerInputFromApprovedRecord,
  hasOathSignerInput,
} from "../../services/ocr/forms/oath.js";
export type {
  OathRosterOcrRecord,
  OathOcrOutput,
  OathPreviewRecord,
} from "../../services/ocr/forms/oath.js";
export {
  VerificationSchema,
  MatchStateSchema,
} from "@hr-automation/contracts/ocr/review";
export type {
  Verification,
  MatchState,
} from "@hr-automation/contracts/ocr/review";

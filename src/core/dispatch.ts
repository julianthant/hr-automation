import { enqueueFromHttp as enqueue, validateEnqueueRequest as validate } from "@hr-automation/runtime/daemon/enqueue-dispatch";
import { loadWorkflow } from "./workflow-loaders.js";

export const enqueueFromHttp = enqueue.bind(null, loadWorkflow);
export const validateEnqueueRequest = validate.bind(null, loadWorkflow);

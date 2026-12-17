import { enqueueFromHttp as enqueue, validateEnqueueRequest as validate } from "@hr-automation/runtime/daemon/enqueue-dispatch";
import { loadWorkflow } from "@hr-automation/workflows/catalog";

export const enqueueFromHttp = enqueue.bind(null, loadWorkflow);
export const validateEnqueueRequest = validate.bind(null, loadWorkflow);

import {
  buildOcrApproveHandler,
  buildOcrForceResearchHandler,
  buildOcrFormsHandler,
  buildOcrPrepareHandler,
  buildOcrReocrWholePdfHandler,
  buildOcrRetryPageHandler,
  buildOcrVerifyRelookupHandler,
} from "./ocr/index.js";
import {
  buildOathUploadCancelHandler,
  buildOathUploadDuplicateCheckHandler,
  buildOathUploadStartHandler,
} from "./oath-upload/http.js";

import { getOcrKeyStatuses } from "@hr-automation/services/ocr/key-status";
import { runtimeDir } from "@hr-automation/tracker/paths";

export function uploadServices(dir: string) {
  const options = { trackerDir: dir };
  return {
    ocr: {
      keyStatus: () => getOcrKeyStatuses(runtimeDir(dir)),
      forms: buildOcrFormsHandler(),
      prepare: buildOcrPrepareHandler(options),
      approve: buildOcrApproveHandler(options),
      forceResearch: buildOcrForceResearchHandler(options),
      verifyRelookup: buildOcrVerifyRelookupHandler(options),
      retryPage: buildOcrRetryPageHandler(options),
      reocrWholePdf: buildOcrReocrWholePdfHandler(options),
    },
    oath: {
      duplicateCheck: buildOathUploadDuplicateCheckHandler(options),
      start: buildOathUploadStartHandler(options),
      cancel: buildOathUploadCancelHandler(options),
    },
  };
}

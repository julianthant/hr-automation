import { classifyPlaywrightError, errorMessage } from "@hr-automation/domain/errors";
import { log } from "@hr-automation/tracker/log";

export function logSettledRejection(
  label: string,
  result: PromiseSettledResult<unknown>,
): boolean {
  if (result.status !== "rejected") return false;
  const classified = classifyPlaywrightError(result.reason);
  log.error(`[${label}] ${classified.kind}: ${classified.summary}`);
  log.debug(`[${label}] full error: ${errorMessage(result.reason)}`);
  return true;
}

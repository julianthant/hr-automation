import type { WorkflowStatusExtensions } from "./queue-row-status.js";

export function isOathSignatureSkipped(entry: { data?: Record<string, string> }): boolean {
  return entry.data?.skipped === "true";
}

export const oathSignatureStatusExtensions: WorkflowStatusExtensions = {
  derivedStatus: (entry) => (isOathSignatureSkipped(entry) ? "skipped" : null),
};

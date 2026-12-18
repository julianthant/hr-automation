import type { WorkflowStatusExtensions } from "./queue-row-status.js";

export const processEidStatusExtensions: WorkflowStatusExtensions = {
  derivedStatus: (entry) => {
    if (entry.status !== "done") return null;
    if (entry.data?.eidResult === "Found") return "eidFound";
    if (entry.data?.eidResult === "Pending") return "eidPending";
    if (entry.data?.eidResult === "Not found") return "notFound";
    return null;
  },
};

import { isTerminalNotFoundEntry } from "./tracker-terminal-display.js";
import type { WorkflowStatusExtensions } from "./queue-row-status.js";

export const personLookupStatusExtensions: WorkflowStatusExtensions = {
  derivedStatus: (entry) =>
    entry.status === "done" &&
    (isTerminalNotFoundEntry(entry) || entry.data?.found === "false")
      ? "notFound"
      : null,
  secondaryTag: (entry, { isDone }) => {
    const activeStatus =
      typeof entry.data?.activeStatus === "string" ? entry.data.activeStatus : null;
    if (activeStatus === "inactive") {
      return {
        text: "IA",
        title: "Inactive",
        className: "bg-warning/12 text-warning border border-warning/30",
      };
    }
    if (
      activeStatus === "active" ||
      activeStatus === "non-hdh" ||
      (isDone && entry.data?.isActive === "true")
    ) {
      return {
        text: "A",
        title: activeStatus === "non-hdh" ? "Active (non-HDH dept)" : "Active",
        className: "bg-success/12 text-success border border-success/30",
      };
    }
    return null;
  },
};

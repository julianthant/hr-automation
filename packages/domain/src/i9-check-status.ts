import type { QueueRowStatusTag, WorkflowStatusExtensions } from "./queue-row-status.js";

export function i9CheckResultTag(entry: {
  data?: Record<string, string>;
}): QueueRowStatusTag | null {
  const found = entry.data?.ucpathFound;
  if (found === "true") {
    return {
      text: "In UCPath",
      title: "Found in UCPath — the person search matched an existing record",
      className: "bg-success/12 text-success border border-success/30",
    };
  }
  if (found === "false") {
    return {
      text: "Not in UCPath",
      title: "Not found in UCPath — the person search returned no match",
      className: "bg-warning/12 text-warning border border-warning/30",
    };
  }
  return null;
}

export const i9CheckStatusExtensions: WorkflowStatusExtensions = {
  secondaryTag: (entry) => i9CheckResultTag(entry),
};

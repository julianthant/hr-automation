import type { WorkflowStatusExtensions } from "./queue-row-status.js";
import { isDelegatedOcrAwaitingApprovalEntry } from "./prep-rows.js";

export const ocrStatusExtensions: WorkflowStatusExtensions = {
  derivedStatus: (entry) =>
    isDelegatedOcrAwaitingApprovalEntry(entry) ? "needsReview" : null,

  secondaryTag: (entry, { isDone }) => {
    if (!isDone) return null;
    if (entry.data?.formType !== "verify") return null;
    const verified = Number.parseInt(entry.data?.verifiedCount ?? "", 10);
    const total = Number.parseInt(entry.data?.recordCount ?? "", 10);
    if (!Number.isFinite(verified) || !Number.isFinite(total) || total <= 0) return null;
    if (verified >= total) return null;
    return {
      text: `${verified}/${total} verified`,
      title: `${verified} of ${total} records verified — open the report for the unresolved records`,
      className: "bg-warning/12 text-warning border border-warning/30",
    };
  },
};

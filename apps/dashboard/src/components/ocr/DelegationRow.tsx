import type { TrackerEntry } from "@/components/shared/types";
import { GroupRowBase } from "@/components/queue-panel/group-row-base";
import { ApprovalDelegationFooterActions } from "@/components/queue-panel/ApprovalDelegationFooterActions";
import { readQueueTitle } from "@hr-automation/domain/queue-title";
import type { WorkflowRunProjection } from "@hr-automation/domain/workflow-runtime/types";

export interface DelegationRowProps {
  parent: TrackerEntry;
  delegatedEntries: TrackerEntry[];
  projection?: WorkflowRunProjection;
  isOperationQueueFocused: boolean;
  onEnterOperationQueue: (parentRunId: string) => void;
  date?: string;
  onDelete?: (id: string) => void;
  operationDrillInEnabled?: boolean;
}

export function DelegationRow({
  parent,
  delegatedEntries,
  projection,
  isOperationQueueFocused,
  onEnterOperationQueue,
  date,
  onDelete,
  operationDrillInEnabled = true,
}: DelegationRowProps) {
  const runId = parent.runId ?? parent.id;
  const title = parent.data?.pdfOriginalName ?? readQueueTitle(parent.data) ?? "Prep batch";

  return (
    <GroupRowBase
      variant="preview"
      title={projection?.title ?? title}
      parentRunId={runId}
      members={delegatedEntries}
      countTone="warning"
      footerRunOrdinal={parent.runOrdinal}
      footerSecondaryId={projection?.subtitle}
      firstTimestamp={parent.timestamp}
      elapsedEntries={[parent, ...delegatedEntries]}
      isFocused={isOperationQueueFocused}
      drillInEnabled={operationDrillInEnabled}
      onEnter={onEnterOperationQueue}
      footerActions={
        <ApprovalDelegationFooterActions
          parent={parent}
          delegatedEntries={delegatedEntries}
          projection={projection}
          operationParentRunId={runId}
          date={date}
          onDelete={onDelete}
        />
      }
    />
  );
}

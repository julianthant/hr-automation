import type { TrackerEntry } from "@/components/shared/types";
import { BumpButton } from "@/components/shared/BumpButton";
import { RetryButton } from "@/components/shared/RetryButton";
import { RowCancelButton } from "@/components/shared/RowCancelButton";
import { DeleteButton } from "@/components/shared/DeleteButton";
import { OperationFooterActions } from "./OperationFooterActions";
import type { WorkflowRunProjection } from "@hr-automation/domain/workflow-runtime/types";

export interface ApprovalDelegationFooterActionsProps {
  parent: TrackerEntry;
  delegatedEntries: TrackerEntry[];
  projection?: WorkflowRunProjection;
  operationParentRunId: string;
  date?: string;
  onDelete?: (id: string) => void;
}

/**
 * Footer controls for preview group cards. Single-signer (and prep-only) cards
 * reuse the same retry/delete affordances as {@link EntryItem}; multi-member
 * cards keep batch-scoped bulk actions and delete the prep parent together with
 * its delegated children.
 *
 * Retry + delete render uniformly for every single-member / preview state — they
 * self-hide only when the kernel's action descriptor disables them (see
 * {@link RetryButton} / {@link DeleteButton}), never on client-side status. This
 * keeps these footers identical to every other queue footer.
 */
export function ApprovalDelegationFooterActions({
  parent,
  delegatedEntries,
  projection,
  operationParentRunId,
  date,
  onDelete,
}: ApprovalDelegationFooterActionsProps) {
  const actions = projection?.actions;

  if (delegatedEntries.length <= 1) {
    const target = delegatedEntries[0] ?? parent;
    const targetProjection = projection?.operationMembers.find(
      (member) => member.runId === (target.runId ?? target.id),
    );
    const targetActions = targetProjection?.actions ?? actions;

    return (
      <>
        <BumpButton
          workflow={target.workflow}
          id={target.id}
          runId={target.runId}
          subject={targetProjection?.title}
          actions={targetActions}
        />
        <RetryButton
          workflow={target.workflow}
          id={target.id}
          runId={target.runId}
          date={date}
          actions={targetActions}
        />
        <RowCancelButton
          workflow={target.workflow}
          id={target.id}
          runId={target.runId}
          date={date}
          subject={targetProjection?.title}
          entry={target}
          actions={targetActions}
        />
        {onDelete && date ? (
          <DeleteButton
            workflow={target.workflow}
            id={target.id}
            date={date}
            runId={target.runId}
            actions={targetActions}
            onDeleted={onDelete}
          />
        ) : null}
      </>
    );
  }

  return (
    <OperationFooterActions
      workflow={parent.workflow}
      date={date}
      operationParentRunId={operationParentRunId}
      memberEntries={delegatedEntries}
      retryMemberEntries={delegatedEntries}
      deleteMemberEntries={[parent, ...delegatedEntries]}
      projection={projection}
      onDeletedIds={(ids) => {
        if (ids.includes(parent.id)) onDelete?.(parent.id);
      }}
    />
  );
}

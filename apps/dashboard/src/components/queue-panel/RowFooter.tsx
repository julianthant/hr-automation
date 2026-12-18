import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { BumpButton } from "@/components/shared/BumpButton";
import { RetryButton } from "@/components/shared/RetryButton";
import { RowCancelButton } from "@/components/shared/RowCancelButton";
import { DeleteButton } from "@/components/shared/DeleteButton";
import type { TrackerEntry } from "@/components/shared/types";
import type { WorkflowActionDescriptor } from "@hr-automation/domain/workflow-runtime/types";

export interface RowFooterRowAction {
  workflow: string;
  id: string;
  runId?: string;
  date?: string;
  actions?: WorkflowActionDescriptor[];
  entry?: TrackerEntry;
  subject?: string;
  onDelete?: (id: string) => void;
}

export interface RowFooterProps {
  time: string;
  runNumber: number;
  secondaryId?: string;
  suppressIdWhenEquals?: string;
  elapsed?: string | null;
  duration?: string | null;
  metaProps?: HTMLAttributes<HTMLDivElement>;
  rowAction?: RowFooterRowAction;
  actions?: ReactNode;
}

export function RowFooter({
  time,
  runNumber,
  secondaryId,
  suppressIdWhenEquals,
  elapsed,
  duration,
  metaProps,
  rowAction,
  actions,
}: RowFooterProps) {
  const showId = secondaryId && secondaryId !== suppressIdWhenEquals;
  const actionCluster =
    actions ??
    (rowAction ? (
      <>
        <BumpButton
          workflow={rowAction.workflow}
          id={rowAction.id}
          runId={rowAction.runId}
          subject={rowAction.subject}
          actions={rowAction.actions}
        />
        <RetryButton
          workflow={rowAction.workflow}
          id={rowAction.id}
          runId={rowAction.runId}
          date={rowAction.date}
          actions={rowAction.actions}
        />
        <RowCancelButton
          workflow={rowAction.workflow}
          id={rowAction.id}
          runId={rowAction.runId}
          date={rowAction.date}
          subject={rowAction.subject}
          entry={rowAction.entry}
          actions={rowAction.actions}
        />
        {rowAction.onDelete && rowAction.date && (
          <DeleteButton
            workflow={rowAction.workflow}
            id={rowAction.id}
            date={rowAction.date}
            actions={rowAction.actions}
            onDeleted={rowAction.onDelete}
          />
        )}
      </>
    ) : null);

  return (
    <>
      <div className="border-t border-border/60" />
      <div className="@container px-3.5 py-1.5 bg-ui-table/75 flex items-center gap-2 text-[11px] font-mono text-muted-foreground min-w-0">
        <div
          {...metaProps}
          className={cn("flex items-center gap-2 @max-[210px]:gap-1 min-w-0 flex-1 outline-none", metaProps?.className)}
        >
          <span className="tabular-nums shrink-0" title={`Run #${runNumber} · ${time}`}>{time}</span>
          <span className="bg-secondary/80 px-1.5 @max-[210px]:px-0 @max-[180px]:hidden py-px rounded font-medium shrink-0 tabular-nums">
            #{runNumber}
          </span>
          {showId && (
            <span
              className="truncate text-foreground/80 flex-shrink min-w-0 tabular-nums @max-[210px]:hidden"
              title={secondaryId}
            >
              {secondaryId}
            </span>
          )}
          <span className="flex-1" />
          {(elapsed || duration) && (
            <span className="tabular-nums truncate @min-[211px]:shrink-0" title={elapsed || duration || undefined}>
              {elapsed || duration}
            </span>
          )}
        </div>
        {actionCluster ? (
          <div className="flex items-center gap-1 shrink-0">{actionCluster}</div>
        ) : null}
      </div>
    </>
  );
}

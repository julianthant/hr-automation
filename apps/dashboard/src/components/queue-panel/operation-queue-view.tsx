import { ArrowLeft, ClipboardList, Images, Inbox } from "lucide-react";
import { EmptyState } from "@/components/shared/EmptyState";
import type { TrackerEntry } from "@/components/shared/types";
import { useMemo } from "react";
import { QueueRows, memberKey } from "./QueueRows";
import { EntryItem } from "./EntryItem";
import { cn } from "@/lib/utils";
import type { WorkflowRunProjection } from "@hr-automation/domain/workflow-runtime/types";

export function resolveDaemonOperationQueueTitle(
  _workflowLabel: string,
  members: TrackerEntry[],
  _operationParentRunId: string,
  titleOverride?: string,
): string {
  const pdfName = members.map((m) => m.data?.pdfOriginalName).find((v) => v != null && v !== "");
  if (pdfName) return pdfName;
  if (titleOverride && /\.pdf$/i.test(titleOverride)) return titleOverride;
  return "";
}

export function OperationQueueBackButton({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      aria-label="Back to queue"
      title="Back to queue"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-secondary/40 text-foreground transition-colors hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
    </button>
  );
}

export function OperationQueuePreviewButton({
  active,
  memberCount,
  onOpen,
}: {
  active?: boolean;
  memberCount?: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={
        typeof memberCount === "number"
          ? `Show batch screenshot preview for ${memberCount} rows`
          : "Show batch screenshot preview"
      }
      aria-pressed={active}
      title="Show batch screenshot preview"
      className={cn(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card",
        active
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-border bg-secondary/40 text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
      )}
    >
      <Images className="h-4 w-4" aria-hidden />
    </button>
  );
}

export function OperationQueuePrepReviewButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Open prep review"
      title="Open prep review"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-info/40 bg-info/10 text-info transition-colors hover:border-info/60 hover:bg-info/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info focus-visible:ring-offset-1 focus-visible:ring-offset-card"
    >
      <ClipboardList className="h-4 w-4" aria-hidden />
    </button>
  );
}

export function OperationQueueMemberList({
  members,
  projections,
  selectedId,
  onSelect,
  displayNames,
  date,
  onDelete,
  emptyDescription = "Members will appear here as the workflow processes them",
}: {
  members: TrackerEntry[];
  projections?: WorkflowRunProjection[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  displayNames?: Map<string, string>;
  date?: string;
  onDelete?: (id: string) => void;
  emptyDescription?: string;
}) {
  const byRun = useMemo(() => new Map(projections?.map(item => [item.runId, item])), [projections]);
  if (members.length === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title="No members yet"
        description={emptyDescription}
      />
    );
  }
  return (
    <QueueRows items={members} rowKey={memberKey} selectedKey={selectedId}>
      {entry => (
        <EntryItem
          key={entry.id}
          entry={entry}
          projection={byRun.get(entry.runId ?? entry.id)}
          displayNames={displayNames}
          selected={selectedId === entry.id}
          onSelect={onSelect}
          date={date}
          onDelete={onDelete}
        />
      )}
    </QueueRows>
  );
}

import { cn } from "@/lib/utils";
import {
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Clock,
  CircleSlash,
  X,
  Ban,
  SearchX,
  ClipboardList,
  UserRoundSearch,
  UserRoundX,
} from "lucide-react";
import { memo, type ComponentType, type SVGProps } from "react";
import type { TrackerEntry } from "@/components/shared/types";
import {
  formatEntryTime,
  getRunNumber,
  resolveEntryId,
  resolveEntryName,
  resolveQueueRowLiveMessage,
} from "@/components/shared/entry-display";
import { useElapsed, formatDuration } from "@/components/hooks/useElapsed";
import { QueueRowCard } from "./QueueRowCard";
import { statusKeyForEntry, statusStyle, type StatusTable } from "@/components/shared/status-styles";
import { resolveQueueRowStatus, isDryRunEntry } from "@hr-automation/domain/queue-row-status";
import "@hr-automation/domain/queue-row-status-index";
import type {
  WorkflowActionDescriptor,
  WorkflowRunProjection,
} from "@hr-automation/domain/workflow-runtime/types";

interface StatusConfig {
  badge: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  iconClass: string;
  iconColor: string;
  label: string;
}

const STATUS_CONFIG: StatusTable<StatusConfig, "cancelled"> = {
  running: {
    badge: "bg-primary/15 text-primary border border-primary/30",
    icon: Loader2,
    iconClass: "animate-spin motion-reduce:animate-none",
    iconColor: "text-primary",
    label: "Running",
  },
  done: {
    badge: "bg-success/12 text-success border border-success/30",
    icon: CheckCircle2,
    iconClass: "",
    iconColor: "text-success",
    label: "Done",
  },
  failed: {
    badge: "bg-destructive/12 text-destructive border border-destructive/30",
    icon: AlertTriangle,
    iconClass: "",
    iconColor: "text-destructive",
    label: "Failed",
  },
  cancelled: {
    badge: "bg-warning/12 text-warning border border-warning/40",
    icon: Ban,
    iconClass: "",
    iconColor: "text-warning",
    label: "Cancelled",
  },
  pending: {
    badge: "bg-warning/12 text-warning border border-warning/30",
    icon: Clock,
    iconClass: "",
    iconColor: "text-warning",
    label: "Queued",
  },
  skipped: {
    badge: "bg-secondary text-muted-foreground border border-border",
    icon: CircleSlash,
    iconClass: "",
    iconColor: "text-muted-foreground",
    label: "Skipped",
  },
  needsReview: {
    badge: "bg-info/12 text-info border border-info/35",
    icon: ClipboardList,
    iconClass: "",
    iconColor: "text-info",
    label: "awaiting review",
  },
  notFound: {
    badge: "bg-secondary/90 text-muted-foreground border border-border/80",
    icon: SearchX,
    iconClass: "",
    iconColor: "text-muted-foreground",
    label: "Not found",
  },
  eidFound: {
    badge: "bg-success/12 text-success border border-success/30",
    icon: CheckCircle2,
    iconClass: "",
    iconColor: "text-success",
    label: "Found",
  },
  eidPending: {
    badge: "bg-warning/12 text-warning border border-warning/30",
    icon: Clock,
    iconClass: "",
    iconColor: "text-warning",
    label: "Pending",
  },
  awaitingApproval: {
    badge: "bg-warning/12 text-warning border border-warning/40",
    icon: UserRoundSearch,
    iconClass: "",
    iconColor: "text-warning",
    label: "Awaiting Approval",
  },
  dismissed: {
    badge: "bg-secondary/90 text-muted-foreground border border-border/80",
    icon: UserRoundX,
    iconClass: "",
    iconColor: "text-muted-foreground",
    label: "Dismissed",
  },
};

function resolveStatusConfig(entry: TrackerEntry, derivedStatus: string | null): StatusConfig {
  const baseKey = statusKeyForEntry(entry);
  if (baseKey === "cancelled") {
    return STATUS_CONFIG.cancelled;
  }
  const key = derivedStatus && Object.hasOwn(STATUS_CONFIG, derivedStatus) ? derivedStatus : baseKey;
  return statusStyle(STATUS_CONFIG, key);
}

interface EntryItemProps {
  entry: TrackerEntry;
  projection?: WorkflowRunProjection;
  title?: string;
  subtitle?: string;
  statusLabel?: string;
  actions?: WorkflowActionDescriptor[];
  displayNames?: Map<string, string>;
  selected: boolean;
  selectionTone?: "primary" | "muted";
  onSelect: (id: string) => void;
  date?: string;
  onDelete?: (id: string) => void;
}

function EntryItemImpl({
  entry,
  projection,
  title,
  subtitle,
  statusLabel,
  actions,
  displayNames,
  selected,
  selectionTone,
  onSelect,
  date,
  onDelete,
}: EntryItemProps) {
  const resolvedName = resolveEntryName(entry, displayNames);
  const derivedStatus = resolveQueueRowStatus(entry, { isDone: false }).derivedStatus;
  const isOcrDelegatedNeedsReview = derivedStatus === "needsReview";
  const isDaemonRunning = entry.status === "running";
  const isCancelled = entry.status === "failed" && entry.step === "cancelled";
  const projectedActions = projection?.actions ?? actions;
  const name = projection?.title ?? title ?? resolvedName;
  const isFailed = entry.status === "failed" && !isCancelled;
  const isDone = entry.status === "done" && !isOcrDelegatedNeedsReview;
  const cfg = resolveStatusConfig(entry, derivedStatus);
  const StatusIcon = cfg.icon;

  const firstTs = entry.firstLogTs || entry.startTimestamp || entry.timestamp;
  const lastTs = entry.lastLogTs || entry.timestamp;
  const elapsed = useElapsed(isDaemonRunning ? firstTs : null);
  const duration =
    (isDone || isFailed || isOcrDelegatedNeedsReview) && firstTs !== lastTs
      ? formatDuration(firstTs, lastTs)
      : null;

  const runNumber = getRunNumber(entry);
  const time = entry.firstLogTs || entry.timestamp
    ? formatEntryTime(entry.firstLogTs || entry.timestamp)
    : "";

  const presetId = typeof entry.data?.__preset === "string" ? entry.data.__preset : undefined;

  const isDryRun = isDryRunEntry(entry);
  const footerSecondaryId = projection?.subtitle ?? subtitle ?? resolveEntryId(entry);
  const liveMessage = resolveQueueRowLiveMessage(entry);
  const showLiveRow =
    (isFailed && Boolean(entry.error)) ||
    Boolean(isDaemonRunning && !isOcrDelegatedNeedsReview && liveMessage);

  const personLookupStatusTag = resolveQueueRowStatus(entry, { isDone }).secondaryTag;

  return (
    <QueueRowCard
      selected={selected}
      selectionTone={selectionTone}
      rootProps={{
        onClick: () => onSelect(entry.id),
        role: "button",
        tabIndex: 0,
        "aria-pressed": selected,
        "aria-label": personLookupStatusTag
          ? `${name || entry.id} — ${personLookupStatusTag.title.toLowerCase()}, ${cfg.label.toLowerCase()}`
          : `${name || entry.id} — ${(statusLabel ?? cfg.label).toLowerCase()}`,
        "data-queue-entry-id": entry.id,
        onKeyDown: (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(entry.id);
          }
        },
        className: cn(isDaemonRunning && "border-primary/30"),
      }}
      footer={{
        time,
        runNumber,
        secondaryId: footerSecondaryId,
        suppressIdWhenEquals: name,
        elapsed: isDaemonRunning && !isOcrDelegatedNeedsReview ? elapsed : null,
        duration: isDone || isFailed || isOcrDelegatedNeedsReview ? duration : null,
        rowAction: {
          workflow: entry.workflow,
          id: entry.id,
          runId: entry.runId,
          date,
          actions: projectedActions,
          entry,
          subject: name || entry.id,
          onDelete,
        },
      }}
    >
      <div className="px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-[14px] text-foreground truncate">
              {name || entry.id}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isDryRun && (
              <span
                title="Dry run — no live system writes (the final irreversible submit is skipped)"
                className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md font-sans tracking-wide uppercase bg-warning/12 text-warning border border-warning/40"
              >
                Dry run
              </span>
            )}
            {presetId && (
              <span
                title={`Run mode: ${presetId}`}
                className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md font-sans bg-primary/15 text-primary"
              >
                {presetId}
              </span>
            )}
            {personLookupStatusTag && (
              <span
                title={personLookupStatusTag.title}
                className={cn(
                  "text-[10px] font-semibold px-1.5 py-0.5 rounded-md font-sans tabular-nums",
                  personLookupStatusTag.className,
                )}
              >
                {personLookupStatusTag.text}
              </span>
            )}
            <span
              className={cn(
                "inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-md font-sans",
                cfg.badge,
              )}
            >
              <StatusIcon aria-hidden className={cn("size-3 shrink-0", cfg.iconClass, cfg.iconColor)} />
              {statusLabel ?? cfg.label}
            </span>
          </div>
        </div>

        {showLiveRow && (
          <div className="mt-1.5 text-xs min-w-0">
            {isFailed && entry.error ? (
              <span className="flex items-center gap-1.5 text-destructive truncate min-w-0">
                <X className="w-3 h-3 shrink-0" aria-hidden />
                <span className="truncate">{entry.error}</span>
              </span>
            ) : (
              <span className="text-primary/85 truncate block">{liveMessage}</span>
            )}
          </div>
        )}
      </div>
    </QueueRowCard>
  );
}

export const EntryItem = memo(EntryItemImpl, (prev, next) => {
  if (prev.selected !== next.selected) return false;
  if (prev.selectionTone !== next.selectionTone) return false;
  if (prev.onSelect !== next.onSelect) return false;
  if (prev.onDelete !== next.onDelete) return false;
  if (prev.date !== next.date) return false;
  if (prev.displayNames !== next.displayNames) return false;
  if (prev.projection !== next.projection) return false;
  if (prev.title !== next.title) return false;
  if (prev.subtitle !== next.subtitle) return false;
  if (prev.statusLabel !== next.statusLabel) return false;
  if (prev.actions !== next.actions) return false;
  return prev.entry._hash === next.entry._hash;
});

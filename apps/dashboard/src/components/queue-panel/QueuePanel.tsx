import { windowShortcuts } from "@/lib/window-shortcuts.js";
import {
  useCallback,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { useRunLauncher } from "../run-modal/run-launch-context";
import { StartRunButton } from "../navigation/TopBarRunButton";
import { FileText, SlidersHorizontal } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { DayPicker } from "@/components/navigation/TopBar";
import { dateLocal } from "@/lib/utils";
import { isAuthRunningEntry } from "./queue-status";
import { StatPills } from "./StatPills";
import { QueueRows, queueItemKey } from "./QueueRows";
import { EntryItem } from "./EntryItem";
import { EmptyState } from "@/components/shared/EmptyState";
import { QueueEmptyCta } from "./QueueEmptyCta";
import { toast } from "@/lib/notify";
import { useWorkflowActionDispatcher } from "@/components/hooks/useWorkflowActionDispatcher";
import { findEnabledAction } from "@/lib/workflow-action-utils";
import { buildRowCancelDispatchArgs } from "@/lib/row-cancel-request";
import {
  OperationQueueBackButton,
  OperationQueueMemberList,
  OperationQueuePrepReviewButton,
  OperationQueuePreviewButton,
} from "./operation-queue-view";
import { OperationRow } from "./OperationRow";
import { DelegationRow } from "@/components/ocr/DelegationRow";
import type { TrackerEntry } from "@/components/shared/types";
import { isDiscardedPrepRow } from "@/components/ocr/types";
import {
  buildQueueProjectionRows,
  type QueueGroupProjectionRow,
  type QueueGroupSurface,
  type QueueEntryProjectionRow,
} from "./queue-surface-classifier";
import { entryMatchesStatusFilter, queueGroupMatchesStatusFilter } from "./queue-status";
import {
  buildDaemonOperationSortRepresentative,
  operationMembersAreAllTerminalNotFound,
  sortQueueEntriesForDisplay,
  sortQueueRenderItems,
  type QueueSortMode,
} from "./queue-sort";
import { QueueSortDropdown } from "./QueueSortDropdown";
import { collapseEntriesForStatStrip } from "./stat-strip-collapse";
import { cn, isEditableFocus } from "@/lib/utils";
import type { WorkflowRuntimePolicyLookup } from "@hr-automation/domain/workflow-runtime/registry";
import type { WorkflowPresentationConfig } from "@hr-automation/domain/workflow-presentation/types";

interface QueuePanelProps {
  entries: TrackerEntry[];
  delegationSourceEntries: TrackerEntry[];
  statPanelEntries?: TrackerEntry[];
  workflow: string;
  workflowLabel: string;
  displayNames?: Map<string, string>;
  runtimePolicies?: WorkflowRuntimePolicyLookup;
  resolvePresentation?: (workflowId: string) => WorkflowPresentationConfig | undefined;
  selectedId: string | null;
  onSelect: (id: string) => void;
  date?: string;
  onDateChange?: (date:string) => void;
  onStartRun?: () => void;
  busyCount?: number;
  onDelete?: (id: string) => void;
  onBulkDeleted?: (ids: string[]) => void;
  reviewingPrepId?: string | null;
  onOpenReview?: (runId: string) => void;
  onReupload?: (reuploadFor: { sessionId: string; previousRunId: string }) => void;
  onOpenOcrReview?: (target: { sessionId: string; runId: string }) => void;
  operationQueueParentRunId?: string | null;
  onEnterOperationQueue?: (parentRunId: string) => void;
  onExitOperationQueue?: () => void;
  onOpenOperationPreview?: () => void;
  loading: boolean;
  queueBulkActionsSlot?: ReactNode;
  runControlsSlot?: ReactNode;
  queueSortMode: QueueSortMode;
  onQueueSortModeChange: (mode: QueueSortMode) => void;
  fill?: boolean;
}

function pickProjectionRows<K extends QueueGroupSurface["kind"]>(
  rows: QueueGroupProjectionRow[],
  kind: K,
): Array<QueueGroupProjectionRow & { surface: Extract<QueueGroupSurface, { kind: K }> }> {
  return rows.filter(
    (row): row is QueueGroupProjectionRow & { surface: Extract<QueueGroupSurface, { kind: K }> } =>
      row.surface.kind === kind,
  );
}

function QueueSortToolbar({
  value,
  onChange,
  disabled,
  leading,
  actions,
}: {
  value: QueueSortMode;
  onChange: (mode: QueueSortMode) => void;
  disabled: boolean;
  leading?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex min-h-8 items-center gap-1.5 min-w-0">
      {leading ? <div className="flex shrink-0 items-center gap-1">{leading}</div> : null}
      <QueueSortDropdown
        value={value}
        onChange={onChange}
        disabled={disabled}
        className="flex-1 min-w-0"
      />
      {actions ? (
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      ) : null}
    </div>
  );
}

const bandNames = ["Needs you", "Active", "Queued", "Completed"] as const;
function bandOf(item: {kind:"group";row:QueueGroupProjectionRow} | {kind:"flat";row:QueueEntryProjectionRow}): number {
  const entry = item.kind==="group" ? item.row.surface.parent : item.row.entry;
  if (entryMatchesStatusFilter(entry,"failed") || isAuthRunningEntry(entry) || entry.step==="awaiting-approval" || entry.data?.eidApproval==="pending") return 0;
  if (entry.status==="running") return 1;
  if (entry.status==="pending" || entry.status==="skipped") return 2;
  return 3;
}

function QueueLoadingSkeleton() {
  return (
    <div className="space-y-0">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="px-5 py-3.5 border-b border-border">
          <div className="flex justify-between mb-2">
            <div className="h-4 w-32 rounded bg-muted motion-safe:animate-pulse" />
            <div className="h-4 w-16 rounded bg-muted motion-safe:animate-pulse" />
          </div>
          <div className="h-3 w-48 rounded bg-muted motion-safe:animate-pulse mt-1" />
          <div className="h-3 w-24 rounded bg-muted motion-safe:animate-pulse mt-2" />
        </div>
      ))}
    </div>
  );
}

export function QueuePanel({
  entries,
  delegationSourceEntries,
  statPanelEntries,
  workflow,
  workflowLabel,
  displayNames,
  runtimePolicies,
  resolvePresentation,
  selectedId,
  onSelect,
  date,
  onDelete,
  onBulkDeleted: _onBulkDeleted,
  reviewingPrepId: _reviewingPrepId,
  onOpenReview,
  onReupload: _onReupload,
  onOpenOcrReview,
  operationQueueParentRunId,
  onEnterOperationQueue,
  onExitOperationQueue,
  onOpenOperationPreview,
  loading,
  onDateChange, onStartRun, busyCount,
  queueBulkActionsSlot,
  runControlsSlot,
  queueSortMode,
  onQueueSortModeChange,
  fill,
}: QueuePanelProps) {
  const [grouped,setGrouped] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string | null>(null);

  const visibleEntries = useMemo(
    () => entries.filter((e) => !isDiscardedPrepRow(e)),
    [entries],
  );

  const visibleDelegationSources = useMemo(
    () => delegationSourceEntries.filter((e) => !isDiscardedPrepRow(e)),
    [delegationSourceEntries],
  );

  const queueProjectionRows = useMemo(
    () =>
      buildQueueProjectionRows({
        entries: visibleEntries,
        delegationSourceEntries: visibleDelegationSources,
        workflow,
        workflowLabel,
        displayNames,
        runtimePolicies,
        resolvePresentation,
      }),
    [visibleEntries, visibleDelegationSources, workflow, workflowLabel, displayNames, runtimePolicies, resolvePresentation],
  );
  const queueSurfaces = queueProjectionRows.surfaces;

  const operationMembersByParentRunId = queueSurfaces.membersByParentRunId;

  const focusedOperationProjection = useMemo(
    () =>
      operationQueueParentRunId
        ? queueProjectionRows.groupRows.find(
            (row) => row.projection.runId === operationQueueParentRunId,
          )?.projection
        : undefined,
    [operationQueueParentRunId, queueProjectionRows.groupRows],
  );

  const operationAnchorIsPrep = useMemo(
    () =>
      Boolean(
        operationQueueParentRunId &&
          queueSurfaces.groupRows.some(
            (surface) =>
              surface.kind === "preview" &&
              surface.parentRunId === operationQueueParentRunId,
          ),
      ),
    [operationQueueParentRunId, queueSurfaces.groupRows],
  );

  const operationQueueMembers = useMemo(
    () =>
      operationQueueParentRunId
        ? operationMembersByParentRunId.get(operationQueueParentRunId) ?? []
        : [],
    [operationQueueParentRunId, operationMembersByParentRunId],
  );

  const previewSurfaces = useMemo(
    () =>
      pickProjectionRows(queueProjectionRows.groupRows, "preview")
        .filter((row): row is QueueGroupProjectionRow & { surface: Extract<QueueGroupSurface, { kind: "preview" }> & { parent: TrackerEntry } } =>
          Boolean(row.surface.parent),
        ),
    [queueProjectionRows.groupRows],
  );

  const operationSurfaces = useMemo(
    () => pickProjectionRows(queueProjectionRows.groupRows, "operation"),
    [queueProjectionRows.groupRows],
  );

  const visiblePreviewSurfaces = useMemo(
    () =>
      previewSurfaces.filter((surface) =>
        queueGroupMatchesStatusFilter(statusFilter, surface.surface.members, surface.surface.parent),
      ),
    [previewSurfaces, statusFilter],
  );

  const visibleOperationSurfaces = useMemo(
    () =>
      operationSurfaces.filter((surface) =>
        queueGroupMatchesStatusFilter(statusFilter, surface.surface.members, surface.surface.parent),
      ),
    [operationSurfaces, statusFilter],
  );

  const filtered = useMemo(() => {
    let result = queueProjectionRows.flatEntries;
    if (statusFilter) {
      result = result.filter((row) => entryMatchesStatusFilter(row.entry, statusFilter));
    }
    return result;
  }, [queueProjectionRows.flatEntries, statusFilter]);

  type UnifiedQueueRow =
    | { kind: "group"; row: QueueGroupProjectionRow; sortKey: string }
    | { kind: "flat"; row: QueueEntryProjectionRow; sortKey: string };

  const sortedUnifiedQueueRows = useMemo((): UnifiedQueueRow[] => {
    const sortItems: Array<UnifiedQueueRow & { rep: TrackerEntry; deferNotFoundBucket?: boolean }> = [];

    for (const row of visiblePreviewSurfaces) {
      sortItems.push({
        kind: "group",
        row,
        sortKey: `preview:${row.surface.parentRunId}`,
        rep: row.surface.parent,
      });
    }

    for (const row of visibleOperationSurfaces) {
      const members = row.surface.members.length > 0
        ? row.surface.members
        : operationMembersByParentRunId.get(row.surface.parentRunId) ?? [];
      sortItems.push({
        kind: "group",
        row,
        sortKey: `operation:${row.surface.parentRunId}`,
        rep: buildDaemonOperationSortRepresentative(
          row.surface.parentRunId,
          members,
          workflowLabel,
        ),
        deferNotFoundBucket: operationMembersAreAllTerminalNotFound(members),
      });
    }

    for (const row of filtered) {
      sortItems.push({
        kind: "flat",
        row,
        sortKey: `flat:${row.entry.id}`,
        rep: row.entry,
      });
    }

    const sorted = sortQueueRenderItems(sortItems, queueSortMode, displayNames);
    if (grouped) sorted.sort((a,b)=>bandOf(a)-bandOf(b));
    return sorted.map((item): UnifiedQueueRow =>
      item.kind === "group"
        ? { kind: "group", row: item.row, sortKey: item.sortKey }
        : { kind: "flat", row: item.row, sortKey: item.sortKey },
    );
  }, [
    grouped,
    visiblePreviewSurfaces,
    visibleOperationSurfaces,
    filtered,
    operationMembersByParentRunId,
    workflowLabel,
    queueSortMode,
    displayNames,
  ]);

  const bands = useMemo(() => {
    const counts = new Map<number, number>();
    if (grouped) for (const item of sortedUnifiedQueueRows) {
      const band = bandOf(item);
      counts.set(band,(counts.get(band) ?? 0)+1);
    }
    return counts;
  },[grouped,sortedUnifiedQueueRows]);

  const sortedFiltered = useMemo(
    () => sortedUnifiedQueueRows.filter((row): row is UnifiedQueueRow & { kind: "flat" } => row.kind === "flat"),
    [sortedUnifiedQueueRows],
  );

  const sortedOperationMembers = useMemo(
    () =>
      sortQueueEntriesForDisplay(operationQueueMembers, queueSortMode, displayNames),
    [operationQueueMembers, queueSortMode, displayNames],
  );

  const statPillSource = statPanelEntries ?? visibleEntries;

  const collapsedStatPillEntries = useMemo(
    () => collapseEntriesForStatStrip(statPillSource),
    [statPillSource],
  );

  const navigableIds = useMemo(() => {
    if (loading) return [];
    if (operationQueueParentRunId) return sortedOperationMembers.map((e) => e.id);
    return sortedFiltered.map((item) => item.row.entry.id);
  }, [loading, operationQueueParentRunId, sortedOperationMembers, sortedFiltered]);

  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const launch = useRunLauncher();
  const { dispatchWorkflowAction } = useWorkflowActionDispatcher();
  const rowsById = useMemo(
    () => new Map(sortedFiltered.map((item) => [item.row.entry.id, item.row])),
    [sortedFiltered],
  );
  const handleRowAction = useCallback((e: KeyboardEvent) => {
    const isRetryChord =
      e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && e.code === "KeyR";
    const isCancelKey =
      e.key === "x" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if ((isRetryChord || isCancelKey) && selectedId && !operationQueueParentRunId) {
      const row = rowsById.get(selectedId);
      if (!row) return;
      const actions = row.projection.actions;
      if (isRetryChord) {
        const retry = findEnabledAction(actions, "retry");
        if (!retry) return;
        e.preventDefault();
        const target = retry.targets[0];
        const workflow = target?.workflowId ?? row.entry.workflow;
        const runId = target?.runId ?? row.entry.runId;
        if (runId) launch({ workflow, source: { workflow, id: target?.id ?? row.entry.id, runId } });
      } else {
        const cancel = findEnabledAction(actions, "cancel");
        if (!cancel) return;
        e.preventDefault();
        const t = toast.loading(`Cancelling ${row.entry.id}…`);
        void dispatchWorkflowAction<{ ok?: boolean; error?: string }>(
          buildRowCancelDispatchArgs({
            workflow: row.entry.workflow,
            id: row.entry.id,
            runId: row.entry.runId,
            date,
            entry: row.entry,
            actions,
          }),
        ).then((r) =>
          r?.ok
            ? toast.success("Cancelled", { id: t, description: row.entry.id })
            : toast.error("Cancel failed", { id: t, description: r?.error }),
        );
      }
    }
  }, [date, dispatchWorkflowAction, launch, operationQueueParentRunId, rowsById, selectedId]);

  const shortcuts = useMemo(() => windowShortcuts(e => {
    if (e.defaultPrevented || document.querySelector('[role=dialog][data-state=open]')) return;
    if (isEditableFocus(e.target)) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return handleRowAction(e);
    if (!navigableIds.length) return;

    e.preventDefault();
    const down = e.key === "ArrowDown";
    const index = navigableIds.indexOf(selectedId ?? "");
    const start = index === -1 && !down ? navigableIds.length : index;
    const nextId = navigableIds[start + (down ? 1 : -1)];
    if (!nextId) return;
    onSelect(nextId);
    requestAnimationFrame(() => {
      const node = scrollAreaRef.current?.querySelector(`[data-queue-entry-id="${CSS.escape(nextId)}"]`);
      if (node instanceof HTMLElement) node.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }), [handleRowAction, navigableIds, onSelect, selectedId]);

  const renderQueueGroupSurface = (row: QueueGroupProjectionRow): ReactNode => {
    const { surface, projection } = row;
    switch (surface.kind) {
      case "preview":
        if (surface.members.length === 0) {
          return (
            <EntryItem
              key={`preview-${surface.parentRunId}`}
              entry={surface.parent}
              projection={row.parentProjection}
              displayNames={displayNames}
              selected={selectedId === surface.parent.id}
              onSelect={onSelect}
              date={date}
              onDelete={onDelete}
            />
          );
        }
        return (
          <DelegationRow
            key={`preview-${surface.parentRunId}`}
            parent={surface.parent}
            delegatedEntries={surface.members}
            projection={projection}
            isOperationQueueFocused={operationQueueParentRunId === surface.parentRunId}
            onEnterOperationQueue={(runId) => onEnterOperationQueue?.(runId)}
            date={date}
            onDelete={onDelete}
            operationDrillInEnabled={!operationQueueParentRunId}
          />
        );
      case "operation":
        return (
          <OperationRow
            key={`operation-${surface.parentRunId}`}
            date={date}
            parentRunId={surface.parentRunId}
            projection={projection}
            displayNames={displayNames}
            parent={surface.parent}
            members={surface.members}
            ocr={surface.ocr}
            selected={selectedId === surface.parent.id}
            selectedId={selectedId}
            onSelect={onSelect}
            onDelete={onDelete}
            {...(onOpenOcrReview ? { onOpenOcrReview } : {})}
          />
        );
      default:
        return assertNeverSurface(surface);
    }
  };

  return (
    <div
      ref={shortcuts}
      className={cn(
        "dashboard-queue-column flex flex-col min-h-0",
        fill
          ? "h-full w-full flex-1"
          : "shrink-0 w-[300px] min-[1440px]:w-[380px] 2xl:w-[460px]",
      )}
    >
      <header className="queue-header" aria-label="Queue header">
        <h2 className="queue-header-title" title={workflowLabel}>{workflowLabel}</h2>
        <div className="queue-header-actions">
          {date && date!==dateLocal() && <span className="text-xs text-warning">{date.slice(5)}</span>}
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" title="Queue options" aria-label="Queue options" className="relative">
                <SlidersHorizontal aria-hidden />
                {(statusFilter || !grouped || queueSortMode!=="start-newest") && <span className="absolute top-0 right-0 size-1.5 rounded-full bg-info" />}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="relay-options w-[300px]">
              {date && onDateChange && <DayPicker date={date} onDateChange={onDateChange}/>}
              <QueueSortDropdown value={queueSortMode} onChange={onQueueSortModeChange} disabled={loading} className="w-full"/>
              {!operationQueueParentRunId && <>
                <StatPills entries={collapsedStatPillEntries} activeFilter={statusFilter} onFilter={setStatusFilter}/>
                <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={grouped} onChange={e=>setGrouped(e.target.checked)} />Group by attention</label>
              </>}
              <button type="button" className="text-left text-info" onClick={()=>{setGrouped(true);setStatusFilter(null);onQueueSortModeChange("start-newest");onDateChange?.(dateLocal());}}>Reset to defaults</button>
              {!operationQueueParentRunId && <div className="flex items-center gap-2 border-t border-border pt-2"><span className="mr-auto">Bulk actions</span>{queueBulkActionsSlot}</div>}
            </PopoverContent>
          </Popover>
          {onStartRun && <StartRunButton onClick={onStartRun} busyCount={busyCount} />}
        </div>
      </header>
      {operationQueueParentRunId ? (
        <div className="shrink-0 px-3 min-[1440px]:px-4 py-2 border-b border-border bg-card/60">
          <QueueSortToolbar
            value={queueSortMode}
            onChange={onQueueSortModeChange}
            disabled={loading}
            leading={<OperationQueueBackButton onBack={() => onExitOperationQueue?.()} />}
            actions={
              <>
                {queueBulkActionsSlot}
                {onOpenOperationPreview ? (
                  <OperationQueuePreviewButton
                    active={selectedId === null}
                    memberCount={operationQueueMembers.length}
                    onOpen={onOpenOperationPreview}
                  />
                ) : null}
                {operationAnchorIsPrep ? (
                  <OperationQueuePrepReviewButton
                    onOpen={() => onOpenReview?.(operationQueueParentRunId)}
                  />
                ) : null}
              </>
            }
          />
        </div>
      ) : null}

      <div ref={scrollAreaRef} className="relay-queue-body flex-1 overflow-y-auto">
        {operationQueueParentRunId ? (
          <OperationQueueMemberList
            members={sortedOperationMembers}
            projections={focusedOperationProjection?.operationMembers}
            selectedId={selectedId}
            onSelect={onSelect}
            displayNames={displayNames}
            date={date}
            onDelete={onDelete}
          />
        ) : (
          <>
            {loading && sortedUnifiedQueueRows.length === 0 ? (
              <QueueLoadingSkeleton />
            ) : sortedUnifiedQueueRows.length === 0 ? (
              <EmptyState
                icon={FileText}
                title={statusFilter ? "No matching runs" : "No runs on this day"}
                description={statusFilter ? "Clear the filter to see all runs." : ""}
                action={statusFilter ? <button type="button" className="relay-secondary" onClick={()=>setStatusFilter(null)}>Clear filter</button>
                  : onStartRun ? <button type="button" className="relay-secondary" onClick={onStartRun}>Start run</button>
                  : <QueueEmptyCta workflow={workflow}/>}
              />
            ) : (
              <QueueRows items={sortedUnifiedQueueRows} rowKey={queueItemKey} selectedKey={selectedId != null ? "flat:" + selectedId : null}>
              {(item,index) => {
                const band = bandOf(item);
                const previous = sortedUnifiedQueueRows[index - 1];
                return <div key={item.sortKey}>
                  {grouped && (!previous || bandOf(previous) !== band) && <div className="relay-band" data-attention={band===0}>
                    {bandNames[band]}<span>{bands.get(band)}</span>
                  </div>}
                  {item.kind === "group" ? (
                  renderQueueGroupSurface(item.row)
                ) : (
                  <EntryItem
                    key={item.row.entry.id}
                    entry={item.row.entry}
                    projection={item.row.projection}
                    displayNames={displayNames}
                    selected={selectedId === item.row.entry.id}
                    onSelect={onSelect}
                    date={date}
                    onDelete={onDelete}
                  />
                )}</div>;
              }}
              </QueueRows>
            )}
          </>
        )}
      </div>

      {runControlsSlot && (
        <div className="flex min-h-12 w-full min-w-0 items-center gap-2 px-3 py-2 min-[1440px]:px-4 bg-card/40 shrink-0">
          {runControlsSlot}
        </div>
      )}
    </div>
  );
}

function assertNeverSurface(surface: never): never {
  throw new Error(`Unsupported queue surface kind: ${JSON.stringify(surface)}`);
}

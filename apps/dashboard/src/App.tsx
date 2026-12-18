import { windowShortcuts } from "./lib/window-shortcuts.js";
import { useState, useCallback, useMemo, useRef } from "react";
import { Toaster } from "./relay/Toaster";
import { toast } from "./lib/notify";
import { type NotificationEntityRef } from "./lib/notifications";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "./components/ui/resizable";
import { TooltipProvider } from "./components/ui/tooltip";
import { WorkspaceRail } from "./components/navigation/TopBar";
import { QueuePanel } from "./components/queue-panel/QueuePanel";
import { countQueuePanelTopLevelRows } from "./components/queue-panel/queue-surface-classifier";
import { resolveDaemonOperationQueueTitle } from "./components/queue-panel/operation-queue-view";
import { LogPanel } from "./components/log-panel/LogPanel";
import { OperationScreenshotsPanel } from "./components/log-panel/OperationScreenshotsPanel";
import {
  OcrReviewPrepProvider,
  OcrReviewPrepToolbar,
  OcrReviewPrepBody,
} from "./components/ocr/OcrReviewPane";
import { TerminalDrawer } from "./components/terminal-drawer/TerminalDrawer";
import { TerminalDrawerProvider } from "./components/hooks/useTerminalDrawer";
import { OperationQueueParentRunIdProvider } from "./components/hooks/useOperationQueueContext";
import { useEntries, type Receive } from "./components/hooks/useEntries";
import { WorkflowsProvider, useWorkflow, useWorkflows, autoLabel } from "./lib/workflows-context";
import { buildWorkflowRailEntryCounts } from "./lib/workflow-rail-counts";
import {
  resolveEntryName,
  buildDisplayNameMap,
  buildDisplayNameEntries,
  collectEntriesForMergedScope,
  mergedGroupPeersForLogPanel,
} from "./components/shared/entry-display";
import type { TrackerEntry, SearchResultRow } from "./components/shared/types";
import { WorkflowRail } from "./components/navigation/WorkflowRail";
import { useRunLaunchController } from "./components/run-modal/RunLauncher";
import { RunLaunchContext } from "./components/run-modal/run-launch-context";
import { getInputRunConfig } from "@hr-automation/contracts/input-run-registry";
import { RetryAllButton } from "./components/queue-panel/RetryAllButton";
import { StopAllButton } from "./components/queue-panel/StopAllButton";
import { DeleteAllButton } from "./components/queue-panel/DeleteAllButton";
import { parsePrepareRowData, isResolvedPrepRow, isDiscardedPrepRow } from "./components/ocr/types";
import { RunModal } from "./components/run-modal/RunModal";
import { isRunModalEnabled } from "./lib/run-modal-registry";
import { dateLocal, isEditableFocus } from "./lib/utils";
import { Settings } from "lucide-react";
import { ShortcutsGuide } from "./components/navigation/ShortcutsGuide";
import { OverviewPanel } from "./components/overview/OverviewPanel";
import { SettingsContext, useSettingsContext, useSettingsDialog } from "./components/hooks/useSettings";
import { SettingsDialog } from "./components/settings/SettingsDialog";
import { ConfigurationFaultBanner } from "./components/settings/ConfigurationFaultBanner";

import type { TrackerEntry as TrackerEntryJsonl } from "@hr-automation/domain/tracker-entry";
import { isResolvedPrepEntry } from "@hr-automation/domain/prep-rows";
import {
  QUEUE_SORT_STORAGE_KEY,
  readStoredQueueSortMode,
  sortQueueEntriesForDisplay,
  queueSortStartTs,
  type QueueSortMode,
} from "./components/queue-panel/queue-sort";
import { AppErrorBoundary } from "./components/shared/AppErrorBoundary";

import { createNavigation, readUrlState } from "./lib/dashboard-navigation.js";
import { reportQueueChanges } from "./lib/queue-notifications.js";

function mapsEqual(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

export function App() {
  const registered = useWorkflows();
  const [route, publish] = useState(readUrlState);
  const [navigation] = useState(() => createNavigation(route, registered, publish));
  const { workflow, selectedId, date, parent: operationQueueParentRunId } = route;
  const { navigate } = navigation;
  const [reviewingPrepId, setReviewingPrepId] = useState<string | null>(null);
  const [runModalReuploadFor, setRunModalReuploadFor] = useState<{ sessionId: string; previousRunId: string } | undefined>(undefined);
  const [queueSortMode, setQueueSortMode] = useState<QueueSortMode>(() =>
    readStoredQueueSortMode(),
  );
  const { notifySettings, changeNotifications, currentNotifications } = useSettingsContext();
  const handleSelectEntry = useCallback((id: string) => {
    if (navigation.selected() !== id) setReviewingPrepId(null);
    navigate({ selectedId: id });
  }, [navigation, navigate]);

  const renderOcrPrepToolbar = useCallback(() => <OcrReviewPrepToolbar />, []);
  const renderOcrPrepBody = useCallback(() => <OcrReviewPrepBody />, []);

  const changeSort = useCallback((mode: QueueSortMode) => {
    setQueueSortMode(mode);
    try {
      localStorage.setItem(QUEUE_SORT_STORAGE_KEY, mode);
    } catch (ignored) { void ignored; }
  }, []);

  const meta = useWorkflow(workflow);
  const wfLabel = meta?.label ?? autoLabel(workflow);
  const receive = useCallback<Receive>((items, groups, previous) => {
    if (navigation.receive(workflow, date, items, groups)) {
      reportQueueChanges(items, groups, previous, {
        date, wfLabel, preferences: currentNotifications(), select: handleSelectEntry,
      });
    }
  }, [navigation, workflow, date, wfLabel, currentNotifications, handleSelectEntry]);
  const { entries, groups: mergeGroups, entriesKey, workflows, wfCounts, wfQueuedCounts, failureCounts, connected, loading } =
    useEntries(workflow, date, receive);

  // Queue-display entries: one per merge group (the primary).
  const dedupedEntries = useMemo<TrackerEntry[]>(
    () => {
      const primaries = mergeGroups.map((g) => g.primary);
      // Match useEntries' newest-first sort so position is stable.
      return [...primaries].sort((a, b) => {
        const aStart = queueSortStartTs(a);
        const bStart = queueSortStartTs(b);
        if (!aStart && bStart) return 1;
        if (aStart && !bStart) return -1;
        if (!aStart && !bStart) return b.timestamp.localeCompare(a.timestamp);
        return bStart.localeCompare(aStart);
      });
    },
    [mergeGroups],
  );

  /** Merged primaries Operator still cares about (excludes approved/discarded prep, etc.). */
  const statPanelEntries = useMemo(
    () => dedupedEntries.filter((e) => !isResolvedPrepEntry(e as TrackerEntryJsonl)),
    [dedupedEntries],
  );

  /** Tracker item ids delegated under the active batch-queue parent (if any). */
  const operationMemberIds = useMemo(() => {
    if (!operationQueueParentRunId) return null;
    const ids = new Set<string>();
    for (const e of entries) {
      if (e.parentRunId === operationQueueParentRunId) ids.add(e.id);
    }
    return ids;
  }, [operationQueueParentRunId, entries]);

  const selectedEntry = useMemo(() => {
    if (!selectedId) return null;
    if (
      operationQueueParentRunId &&
      operationMemberIds?.has(selectedId)
    ) {
      const hit = entries.find(
        (e) => e.id === selectedId && e.parentRunId === operationQueueParentRunId,
      );
      if (hit) return hit;
    }
    return (
      dedupedEntries.find((e) => e.id === selectedId) ??
      entries.find((e) => e.id === selectedId) ??
      null
    );
  }, [
    selectedId,
    operationQueueParentRunId,
    operationMemberIds,
    entries,
    dedupedEntries,
  ]);


  const runtimePolicies = useMemo(
    () => new Map(
      registered
        .filter((item) => item.runtimePolicy)
        .map((item) => [item.name, item.runtimePolicy!]),
    ),
    [registered],
  );

  const presentationByWorkflow = useMemo(
    () => new Map(registered.map((m) => [m.name, m.presentation])),
    [registered],
  );
  const resolvePresentation = useCallback(
    (workflowId: string) => presentationByWorkflow.get(workflowId),
    [presentationByWorkflow],
  );

  /** Matches QueuePanel group cards + flat rows (not strip-collapse primaries). */
  const queuePanelTopLevelCount = useMemo(
    () =>
      countQueuePanelTopLevelRows({
        entries: dedupedEntries.filter((e) => !isDiscardedPrepRow(e)),
        delegationSourceEntries: entries.filter((e) => !isDiscardedPrepRow(e)),
        workflow,
        workflowLabel: wfLabel,
        runtimePolicies,
      }),
    [dedupedEntries, entries, workflow, wfLabel, runtimePolicies],
  );

  // Per-entry base-name labels for the queue / log header / toasts. Stamped
  // rows resolve their title from queue row kind (resolveQueueRowPresentation)
  // before this map is consulted; the map supplies bare base names for legacy /
  // unstamped rows and delegated-label inheritance. No session-local ordinals.
  const displayNameEntries = useMemo(
    () =>
      buildDisplayNameEntries({
        visibleEntries: dedupedEntries,
        sourceEntries: entries,
      }),
    [dedupedEntries, entries],
  );

  const displayNamesRef = useRef<Map<string, string>>(new Map());
  const displayNames = useMemo(() => {
    const next = buildDisplayNameMap(displayNameEntries, wfLabel);
    const prev = displayNamesRef.current;
    if (mapsEqual(prev, next)) return prev;
    displayNamesRef.current = next;
    return next;
  }, [displayNameEntries, wfLabel]);

  const [showOverview, setShowOverview] = useState(false);
  const { open: showSettings, setOpen: setShowSettings, show } = useSettingsContext();
  const [sessionSlot,setSessionSlot] = useState<HTMLSpanElement|null>(null);
  const { open: launch, dialog: runDialog } = useRunLaunchController(name => {
    handleWorkflowChange(name, null, dateLocal());
  });
  const handleWorkflowChange = useCallback((wf: string, id: string | null = null, nextDate?: string) => {
    setShowOverview(false);
    setShowSettings(false);
    navigate({ workflow: wf, selectedId: id, parent: null, ...(nextDate && { date: nextDate }) });
  }, [setShowSettings, navigate]);

  // Rail "Dashboard" entry — land on the cross-workflow Overview.
  const handleShowOverview = useCallback(() => {
    setShowOverview(true);
    setShowSettings(false);
  }, [setShowSettings]);

  // Navbar gear — open the Settings overlay. Entering is free (the draft
  // persists across open/close; Save commits, Revert discards).
  const handleShowSettings = useCallback(() => show(), [show]);

  const handleDateChange = useCallback((d: string) => {
    navigate({ date: d, parent: null });
  }, [navigate]);

  // Global keyboard shortcuts (row-level ↑/↓/r/x live in QueuePanel). A "g t"
  // sequence jumps to today; "?" toggles the reference guide.
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const gPressedAtRef = useRef(0);

  const shortcuts = useMemo(() => windowShortcuts(e => {
    if (isEditableFocus(e.target)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (showSettings || document.querySelector('[role="dialog"][data-state="open"]')) return;

    if (e.key === "?") {
      e.preventDefault();
      setShortcutsOpen((v) => !v);
    } else if (e.key === "/") {
      e.preventDefault();
      document.getElementById("history-search")?.click();
    } else if (e.key === "[" || e.key === "]") {
      if (workflows.length === 0) return;
      const idx = workflows.indexOf(workflow);
      if (idx === -1) return;
      e.preventDefault();
      const len = workflows.length;
      const nextIdx = e.key === "]" ? (idx + 1) % len : (idx - 1 + len) % len;
      handleWorkflowChange(workflows[nextIdx]);
    } else if (e.key === "g") {
      gPressedAtRef.current = performance.now();
    } else if (e.key === "t") {
      if (performance.now() - gPressedAtRef.current < 700) {
        e.preventDefault();
        handleDateChange(dateLocal());
      }
      gPressedAtRef.current = 0;
    } else if (e.key === "Escape") {
      // Let any open dialog own Escape; otherwise close the guide.
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      setShortcutsOpen(false);
    }
  }), [workflows, workflow, handleWorkflowChange, handleDateChange, showSettings]);

  const handleSearchSelect = useCallback((row: SearchResultRow) => {
    handleWorkflowChange(row.workflow, row.id, row.date);
  }, [handleWorkflowChange]);

  const handleOpenNotification = useCallback((ref: NotificationEntityRef) => {
    handleWorkflowChange(ref.workflow, ref.id, ref.date);
  }, [handleWorkflowChange]);

  const handleOpenReview = useCallback((runId: string) => {
    setReviewingPrepId(runId);
  }, []);
  // Operation coordinator rows link to their OCR review row, which lives in the
  // OCR panel. Switch to the OCR workflow, select the OCR row (by its id =
  // sessionId), and arm the Preview/review gate by setting reviewingPrepId to
  // the OCR run's id — the gate compares `reviewingPrepId === selectedEntry.runId`,
  // so selecting alone would land on the default Events tab, not the review tab.
  const handleOpenOcrReview = useCallback(
    (target: { sessionId: string; runId: string }) => {
      if (workflow !== "ocr") handleWorkflowChange("ocr", target.sessionId);
      else navigate({ selectedId: target.sessionId });
      setReviewingPrepId(target.runId);
    },
    [workflow, handleWorkflowChange, navigate],
  );
  const handleReupload = useCallback(
    (target: { sessionId: string; previousRunId: string }) => setRunModalReuploadFor(target), [],
  );
  const handleEnterOperationQueue = useCallback((parentRunId: string) => {
    // One batch view at a time — drilling into another batch while scoped would
    // nest batch context and break toolbar / bulk actions expectations.
    if (operationQueueParentRunId !== null) {
      if (operationQueueParentRunId === parentRunId) return;
      toast.warning("Already viewing a batch", {
        description: "Use Back to return to the queue before opening another batch.",
        duration: 5000,
      });
      return;
    }
    // Batch queue mode exits any open prep review and clears any selected child.
    setReviewingPrepId(null);
    navigate({ selectedId: null, parent: parentRunId });
  }, [operationQueueParentRunId, navigate]);
  const handleExitOperationQueue = useCallback(() => {
    navigate({ parent: null });
  }, [navigate]);
  const handleOpenOperationPreview = useCallback(() => {
    setReviewingPrepId(null);
    navigate({ selectedId: null });
  }, [navigate]);

  const handleDeleteEntry = useCallback((id: string) => {
    if (selectedId === id) navigate({ selectedId: null });
  }, [selectedId, navigate]);

  const handleBulkDeleted = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const removed = new Set(ids);
      if (selectedId && removed.has(selectedId)) navigate({ selectedId: null });
    },
    [selectedId, navigate],
  );

  const entryCounts = useMemo(
    () =>
      buildWorkflowRailEntryCounts({
        wfCounts,
        activeWorkflow: workflow,
        activeEntriesKey: entriesKey,
        activeQueuePanelTopLevelCount: queuePanelTopLevelCount,
      }),
    [wfCounts, workflow, entriesKey, queuePanelTopLevelCount],
  );

  const operationPreviewMembers = useMemo(
    () =>
      operationQueueParentRunId
        ? dedupedEntries.filter((e) => e.parentRunId === operationQueueParentRunId)
        : [],
    [operationQueueParentRunId, dedupedEntries],
  );

  const sortedOperationPreviewMembers = useMemo(
    () =>
      operationQueueParentRunId
        ? sortQueueEntriesForDisplay(operationPreviewMembers, queueSortMode, displayNames)
        : [],
    [operationQueueParentRunId, operationPreviewMembers, queueSortMode, displayNames],
  );

  const operationPreviewPanelTitle = useMemo(() => {
    if (!operationQueueParentRunId) return `${wfLabel} batch preview`;
    return `${resolveDaemonOperationQueueTitle(wfLabel, operationPreviewMembers, operationQueueParentRunId)} preview`;
  }, [operationQueueParentRunId, operationPreviewMembers, wfLabel]);

  const primariesForBulkActions = useMemo(() => {
    if (!operationQueueParentRunId) return dedupedEntries;
    return entries.filter((e) => e.parentRunId === operationQueueParentRunId);
  }, [operationQueueParentRunId, dedupedEntries, entries]);

  const bulkActionEntries = useMemo(
    () => collectEntriesForMergedScope(mergeGroups, primariesForBulkActions),
    [mergeGroups, primariesForBulkActions],
  );

  /** All item ids in the same scope as Delete all / Stop — any status (done, not-found, failed, …). */
  const retryAllIds = useMemo(() => {
    const entries = bulkActionEntries.filter((e) => !isResolvedPrepRow(e));
    return [...new Set(entries.map((e) => e.id))];
  }, [bulkActionEntries]);

  const stopAllTargets = useMemo(
    () =>
      bulkActionEntries
        .filter(
          (e) =>
            e.workflow === workflow &&
            (e.status === "pending" || e.status === "running"),
        )
        .map((e) => ({
          id: e.id,
          status: e.status as "pending" | "running",
          ...(e.runId ? { runId: e.runId } : {}),
        })),
    [bulkActionEntries, workflow],
  );

  const prepareBusyCount = useMemo(
    () =>
      dedupedEntries.filter(
        (e) =>
          (e.status === "pending" || e.status === "running") &&
          parsePrepareRowData(e.data) !== null,
      ).length,
    [dedupedEntries],
  );

  return (
    <OperationQueueParentRunIdProvider parentRunId={operationQueueParentRunId}>
    <TooltipProvider delayDuration={150} skipDelayDuration={300}>
    <RunLaunchContext.Provider value={launch}>
    <TerminalDrawerProvider>
    <div ref={shortcuts} data-connected={connected} className="dashboard-shell relative flex flex-col h-screen overflow-hidden">
      <WorkspaceRail date={date} sessionRef={setSessionSlot}
        onOpenNotification={handleOpenNotification}
        palette={{
          onSelect: handleSearchSelect, onWorkflow: handleWorkflowChange,
          onOverview: handleShowOverview, onSettings: handleShowSettings,
          onStart: !showOverview && (getInputRunConfig(workflow) || isRunModalEnabled(workflow))
            ? () => launch({ workflow }) : undefined,
          recentRuns: () => dedupedEntries.filter(entry => !entry.parentRunId).slice(0, 10).map(entry => ({
            workflow: entry.workflow, date, id: entry.id, runId: entry.runId ?? "",
            status: entry.status, displayStatus: entry.step === "cancelled" ? "Cancelled" : entry.status,
            summary: resolveEntryName(entry, displayNames) || entry.id, lastTs: entry.timestamp,
          })),
        }}
        failureCounts={failureCounts ?? {}}
        tools={
          <button type="button" onClick={handleShowSettings} aria-label="Settings" aria-pressed={showSettings} title="Settings">
            <Settings aria-hidden />
          </button>
        }>
        {collapsed => <WorkflowRail collapsed={collapsed} workflow={workflow} workflows={workflows}
          entryCounts={entryCounts} queuedCounts={wfQueuedCounts} onWorkflowChange={handleWorkflowChange}
          overviewActive={showOverview} onShowOverview={handleShowOverview}
          onStart={wf => {handleWorkflowChange(wf);launch({ workflow: wf });}} />}
      </WorkspaceRail>
      <main className="relay-main min-h-0 flex flex-1 flex-col">
      <ConfigurationFaultBanner onOpenSettings={handleShowSettings} />
      <div className="flex flex-1 overflow-hidden">
        {showOverview ? (
          <OverviewPanel
            onDateChange={handleDateChange}
            workflows={workflows}
            wfCounts={wfCounts}
            failureCounts={failureCounts ?? {}}
            date={date}
            onPick={handleWorkflowChange}
          />
        ) : (
        <ResizablePanelGroup
          direction="horizontal"
          autoSaveId="relay.queue-split-v2"
          className="relay-columns min-w-0 flex-1"
        >
          <ResizablePanel
            id="queue"
            order={1}
            defaultSize={29}
            minSize={24}
            maxSize={50}
            className="flex"
          >
        <QueuePanel
          entries={dedupedEntries}
          delegationSourceEntries={entries}
          statPanelEntries={statPanelEntries}
          workflow={workflow}
          workflowLabel={wfLabel}
          runtimePolicies={runtimePolicies}
          resolvePresentation={resolvePresentation}
          displayNames={displayNames}
          selectedId={selectedId}
          onSelect={handleSelectEntry}
          date={date}
          onDelete={handleDeleteEntry}
          onBulkDeleted={handleBulkDeleted}
          reviewingPrepId={reviewingPrepId}
          onOpenReview={handleOpenReview}
          onReupload={handleReupload}
          onOpenOcrReview={handleOpenOcrReview}
          operationQueueParentRunId={operationQueueParentRunId}
          onEnterOperationQueue={handleEnterOperationQueue}
          onExitOperationQueue={handleExitOperationQueue}
          onOpenOperationPreview={handleOpenOperationPreview}
          loading={loading}
          queueSortMode={queueSortMode}
          onQueueSortModeChange={changeSort}
          onDateChange={handleDateChange}
          busyCount={prepareBusyCount}
          onStartRun={getInputRunConfig(workflow) || isRunModalEnabled(workflow) ? () => launch({ workflow }) : undefined}
          queueBulkActionsSlot={
            <>
              <RetryAllButton
                workflow={workflow}
                ids={retryAllIds}
                items={bulkActionEntries
                  .filter((e) => !isResolvedPrepRow(e))
                  .map((e) => ({
                    id: e.id,
                    ...(e.runId ? { runId: e.runId } : {}),
                  }))}
                date={date}
                parentRunId={operationQueueParentRunId ?? undefined}
              />
              <StopAllButton workflow={workflow} items={stopAllTargets} />
              <DeleteAllButton
                workflow={workflow}
                date={date}
                entries={bulkActionEntries.map((e) => ({
                  id: e.id,
                  ...(e.runId ? { runId: e.runId } : {}),
                }))}
                onDeleted={handleBulkDeleted}
              />
            </>
          }
          fill
        />
          </ResizablePanel>
          <ResizableHandle withHandle={false} className="relay-split" />
          <ResizablePanel id="detail" order={2} defaultSize={71} minSize={40} className="relay-detail flex">
        {(() => {
          if (operationQueueParentRunId && !selectedEntry) {
            return (
              <OperationScreenshotsPanel
                members={sortedOperationPreviewMembers}
                displayNames={displayNames}
                title={operationPreviewPanelTitle}
              />
            );
          }

          // The OCR review surface lives as the Preview tab inside the
          // LogPanel. Keep that tab separate from the batch screenshot
          // preview panel above.
          // Downstream workflows (oath-signature, emergency-contact) get
          // their own kernel queue rows after Approve and must NOT show the
          // Preview tab — only the OCR parent row owns the review UI.
          const isPrepEntry =
            selectedEntry?.workflow === "ocr" &&
            selectedEntry?.data?.mode === "prepare";
          const wantsPreview =
            isPrepEntry && reviewingPrepId === (selectedEntry?.runId ?? selectedEntry?.id);
          return (
            <LogPanel
              entry={selectedEntry}
              workflow={workflow}
              date={date}
              allEntries={entries}
              displayNames={displayNames}
              siblings={
                selectedEntry
                  ? mergedGroupPeersForLogPanel(selectedEntry.id, mergeGroups)
                  : []
              }
              onDeleteEntry={() => handleDeleteEntry(selectedEntry?.id ?? "")}
              previewAvailable={isPrepEntry}
              previewHeaderSlot={isPrepEntry ? renderOcrPrepToolbar : undefined}
              previewSlot={isPrepEntry ? renderOcrPrepBody : undefined}
              wrapPreview={children => (
                <OcrReviewPrepProvider active entry={selectedEntry}
                  onClose={() => setReviewingPrepId(null)}
                  onReupload={handleReupload}>
                  {children}
                </OcrReviewPrepProvider>
              )}
              defaultTab={wantsPreview && reviewingPrepId ? "preview" : undefined}
            />
          );
        })()}
          </ResizablePanel>
        </ResizablePanelGroup>
        )}
      </div>
      <TerminalDrawer sessionSlot={sessionSlot} connected={connected} viewingHistory={date !== dateLocal()} queuedCounts={wfQueuedCounts} />
      </main>
      {runDialog}
      <ShortcutsGuide open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <SettingsDialog
        open={showSettings}
        onOpenChange={setShowSettings}
        notifySettings={notifySettings}
        onNotifySettingsChange={changeNotifications}
      />
      {/* Reupload RunModal — opened by the Reupload action in the OCR review toolbar */}
      {runModalReuploadFor && <RunModal
        open
        onOpenChange={open => { if (!open) setRunModalReuploadFor(undefined); }}
        workflow="ocr"
        reuploadFor={runModalReuploadFor}
      />}
    </div>
    </TerminalDrawerProvider>
    </RunLaunchContext.Provider>
    </TooltipProvider>
    </OperationQueueParentRunIdProvider>
  );
}

export function DashboardApp() {
  const settings = useSettingsDialog();
  return (
    <AppErrorBoundary>
      <Toaster />
      <WorkflowsProvider>
        <SettingsContext.Provider value={settings}><App /></SettingsContext.Provider>
      </WorkflowsProvider>
    </AppErrorBoundary>
  );
}

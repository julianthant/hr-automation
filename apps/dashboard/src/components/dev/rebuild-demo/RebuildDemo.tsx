import { useDemoTime } from "./DemoTopBarSurfaces.js";
import { windowShortcuts } from "@/lib/window-shortcuts.js";
import type { CSSProperties } from "react";
import { useScopedState } from "@/components/hooks/useScopedState";
import { useCallback, useMemo, useState } from "react";
import { PanelRight } from "lucide-react";
import { DemoLogPanel, tabsFor, type DemoTab } from "./DemoLogPanel";
import { computeVisibleIds, DemoQueue, type DemoFilter, type DemoQueueState, type DemoView } from "./DemoQueue";
import { DemoCatalogView } from "./DemoCatalogView";
import { DemoUiKit } from "./DemoUiKit";
import { CommandResultFeed, ConfirmCommandDialog, toastAppliedCommandResult, type PendingCommand } from "./DemoActions";
import { DemoRunStartButton, DemoRunStartSurfaces } from "./DemoRunStart";
import { RenameRunDialog, type PendingRename } from "./DemoRunIdentity";
import { submitDemoCommand, type DemoCommandResult } from "./demo-commands";
import type { ActionDescriptorWire } from "./demo-wire";
import { DemoQueueToolbar, runBulkCommand, type BulkOutcome } from "./DemoBulkBar";
import { DemoSettingsPage, DemoStorageBanner, type SettingsSectionKey } from "./DemoSettings";
import { DemoArchivePage } from "./DemoArchive";
import { DemoExplorerPage } from "./DemoExplorer";
import { DemoActivityReportPage } from "./DemoActivityReport";
import type { StorageMode } from "./demo-settings-wire";
import {
  DEFAULT_WORKFLOW,
  countRows,
  DemoSessionPanel,
  DemoStatusFilters,
  DemoTopBar,
  DemoWorkflowPanelToggle,
  DemoWorkflowSidebar,
  DemoWorkflowWindow,
  type DemoShellView,
  rowInBucket,
  rowsForWorkflow,
  topLevelRows,
  useWorkflowPanelMode,
} from "./DemoShell";
import { ALL_DEMO_ROWS as DEMO_ROWS, DEMO_DAY, dayOfRow } from "./demo-days";
import {
  canGoBack,
  canGoForward,
  currentPlace,
  goBack,
  goForward,
  initNavHistory,
  navDestinationLabel,
  pushPlace,
  selectPlace,
  type DemoNavHistory,
} from "./demo-nav-history";
import {
  EmptyState,
  Panel,
  PanelBody,
  ToastStack,
  TooltipProvider,
  dsIcon,
  openContextMenuFor,
  useDemoTheme,
  useDsModalOpen,
  useToastQueue,
} from "./demo-ui";
import {
  ATTENTION_STATUSES,
  type DemoRow,
  type DemoSortKey,
  effectiveStatus,
  groupNeedsExpanding,
  LIVE_SEQUENCE,
  memberAttentionIds,
} from "./demo-data";

export function RebuildDemo() {
  const { theme, toggleTheme } = useDemoTheme();
  const [navHistory, setNavHistory] = useState<DemoNavHistory>(() =>
    initNavHistory({ workflow: DEFAULT_WORKFLOW, rowId: "oath-summer", tab: null }),
  );
  const { workflow: activeWorkflow, rowId: selectedId, tab: currentTab } = navHistory.places[navHistory.index];
  const tab = currentTab as DemoTab | null;
  const setTab = useCallback((next: DemoTab) => {
    setNavHistory(prev => pushPlace(prev, { ...prev.places[prev.index], tab: next }));
  }, []);
  const [shellView, setShellView] = useState<DemoShellView>("queue");
  const [settingsSection] = useState<SettingsSectionKey>("general");
  const { mode: panelMode, setMode: setPanelMode, cycleMode: cyclePanelMode, opened: panelOpened } = useWorkflowPanelMode();
  const [day, setDay] = useState(DEMO_DAY);
  const [view, setView] = useState<DemoView>({ kind: "queue" });
  const [filter, setFilter] = useState<DemoFilter>("all");
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(
    () => new Set(Object.values(DEMO_ROWS).filter((r) => r.rowType === "group" && groupNeedsExpanding(r)).map((r) => r.id)),
  );
  const [checkedIds, setCheckedIds] = useState<ReadonlySet<string>>(
    () => new Set(Object.values(DEMO_ROWS).filter((r) => r.checkedByDefault).map((r) => r.id)),
  );
  const [openWells, setOpenWells] = useState<ReadonlySet<string>>(() => new Set());
  const [storage, setStorage] = useState<StorageMode>("read-write");
  const [runStartOpen, setRunStartOpen] = useState(false);
  const modalOpen = useDsModalOpen();
  const queue = useToastQueue();
  const { toast } = queue.value;

  const [sort, setSort] = useState<DemoSortKey>("attention");
  const [selectMode, setSelectMode] = useState(false);
  const [bulkIds, setBulkIds] = useScopedState<ReadonlySet<string>>(JSON.stringify([activeWorkflow, filter]), new Set());
  const [bulkOutcome, setBulkOutcome] = useState<BulkOutcome | null>(null);

  const [renames, setRenames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [pendingRename, setPendingRename] = useState<PendingRename | null>(null);
  const withIdentity = useCallback(
    (r: DemoRow): DemoRow => {
      const named = renames.get(r.id);
      if (!named) return r;
      return {
        ...r,
        displayName: named,
        actions: r.actions.map((a) => (a.command === "rename" ? { ...a, label: "Rename run…" } : a)),
      };
    },
    [renames],
  );

  const [results, setResults] = useState<DemoCommandResult[]>([]);
  const [pending, setPending] = useState<PendingCommand | null>(null);
  const [refreshedVersions, setRefreshedVersions] = useState<ReadonlyMap<string, number>>(() => new Map());

  const select = useCallback((id: string, workflow?: string) => {
    setNavHistory(prev => selectPlace(prev, workflow ?? prev.places[prev.index].workflow, id, DEMO_ROWS[id]?.wfLabel, null));
  }, []);

  const openPanel = useCallback(
    (workflow: string, id: string) => {
      setFilter("all");
      setView({ kind: "queue" });
      select(id, workflow);
    },
    [select],
  );

  const navigateTo = useCallback(
    (workflow: string, id: string, rowDay: string) => {
      setDay(rowDay);
      setShellView("queue");
      openPanel(workflow, id);
    },
    [openPanel],
  );

  const tick = useDemoTime(navigateTo, toast);
  const liveCount = Math.min(Math.floor(tick / 4), LIVE_SEQUENCE.length);

  const dispatchCommand = useCallback(
    (row: DemoRow, action: ActionDescriptorWire): DemoCommandResult => {
      const result = submitDemoCommand(row, action, { knownVersion: refreshedVersions.get(row.id) ?? action.expectedVersion, tick });
      if (result.state === "applied") {
        toastAppliedCommandResult(toast, result);
      } else {
        setResults((prev) => [result, ...prev].slice(0, 4));
      }
      return result;
    },
    [refreshedVersions, tick, toast],
  );

  const runAction = useCallback(
    (row: DemoRow, action: ActionDescriptorWire): DemoCommandResult | void => {
      if (action.kind === "navigation") {
        if (action.navigate?.kind === "drill") setView({ kind: "drill", groupId: row.id });
        else if (action.navigate?.kind === "panel" && action.navigate.workflow && action.navigate.runId) {
          setFilter("all");
          setView({ kind: "queue" });
          select(action.navigate.runId, action.navigate.workflow);
        } else select(row.id);
        return;
      }
      if (action.command === "rename") {
        setPendingRename({ row, action });
        return;
      }
      if (action.confirm) {
        setPending({ row, action });
        return;
      }
      return dispatchCommand(row, action);
    },
    [dispatchCommand, select],
  );

  const dayRows = useMemo(() => topLevelRows(day).map(withIdentity), [day, withIdentity]);
  const scopedRows = useMemo(() => rowsForWorkflow(dayRows, activeWorkflow), [dayRows, activeWorkflow]);
  const counts = useMemo(() => countRows(scopedRows), [scopedRows]);

  const state: DemoQueueState = useMemo(
    () => ({
      view,
      filter,
      selectedId,
      checkedIds,
      expandedGroups,
      openWells,
      sort,
      selectMode,
      bulkIds,
      tick,
      panelWorkflow: activeWorkflow,
    }),
    [view, filter, selectedId, checkedIds, expandedGroups, openWells, sort, selectMode, bulkIds, tick, activeWorkflow],
  );

  const bulkCandidates = useMemo(() => scopedRows.filter((r) => rowInBucket(r, filter)), [scopedRows, filter]);

  const changeDay = useCallback(
    (next: string) => {
      setDay(next);
      setView({ kind: "queue" });
      const rows = topLevelRows(next);
      if (rows.some((r) => r.id === selectedId)) return;
      const inPanel = rows.find((r) => r.wfLabel === activeWorkflow);
      const landing = inPanel ?? rows[0];
      if (!landing) return;
      select(landing.id, landing.wfLabel);
    },
    [select, selectedId, activeWorkflow],
  );

  const handlers = useMemo(
    () => ({
      onSelect: select,
      onAction: runAction,
      onFilter: setFilter,
      onDrillIn: (groupId: string) => setView({ kind: "drill", groupId }),
      onBack: () => setView({ kind: "queue" }),
      onOpenPanel: openPanel,
      onToggleGroup: (groupId: string) =>
        setExpandedGroups((prev) => {
          const next = new Set(prev);
          if (next.has(groupId)) next.delete(groupId);
          else next.add(groupId);
          return next;
        }),
      onToggleWell: (groupId: string) =>
        setOpenWells((prev) => {
          const next = new Set(prev);
          if (next.has(groupId)) next.delete(groupId);
          else next.add(groupId);
          return next;
        }),
      onToggleBulk: (id: string) =>
        setBulkIds((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        }),
    }),
    [select, openPanel, runAction, setBulkIds],
  );

  const toggleChecked = useCallback((id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const changeWorkflow = useCallback((label: string) => {
    setNavHistory(prev => {
      const place = prev.places[prev.index];
      return selectPlace(prev, label, place.rowId, DEMO_ROWS[place.rowId]?.wfLabel, place.tab);
    });
    setView({ kind: "queue" });
  }, []);

  const travel = useCallback((direction: "back" | "forward") => {
    const next = direction === "back" ? goBack(navHistory) : goForward(navHistory);
    const place = currentPlace(next);
    if (next === navHistory || !place) return;
    const row = DEMO_ROWS[place.rowId];
    if (row) setDay(dayOfRow(row));
    setShellView("queue");
    setView({ kind: "queue" });
    setNavHistory(next);
  }, [navHistory]);

  const navBackTo = navDestinationLabel(navHistory, "back", (id) => DEMO_ROWS[id]?.displayName ?? DEMO_ROWS[id]?.title);
  const navForwardTo = navDestinationLabel(navHistory, "forward", (id) => DEMO_ROWS[id]?.displayName ?? DEMO_ROWS[id]?.title);

  const navigateRows = useCallback((e: KeyboardEvent) => {
    const visible = computeVisibleIds(scopedRows, { view, filter, expandedGroups, sort });
    const idx = visible.indexOf(selectedId);

    if (e.key === "j" || e.key === "ArrowDown") {
      e.preventDefault();
      select(visible[Math.min(idx + 1, visible.length - 1)] ?? visible[0]);
    } else if (e.key === "k" || e.key === "ArrowUp") {
      e.preventDefault();
      select(visible[Math.max(idx - 1, 0)] ?? visible[0]);
    } else if (e.key === "n") {
      e.preventDefault();
      const attention = view.kind === "drill" ? memberAttentionIds(view.groupId) : visible.filter(
        (id) => ATTENTION_STATUSES.includes(effectiveStatus(DEMO_ROWS[id])) && DEMO_ROWS[id].containment !== "rejected",
      );
      const next = attention.find((id) => visible.indexOf(id) > idx) ?? attention[0];
      if (next) select(next);
    }
  }, [scopedRows, view, filter, expandedGroups, sort, selectedId, select]);

  const shortcuts = useMemo(() => windowShortcuts(e => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (modalOpen || target?.closest("[data-ds-toast-viewport]")) return;

    if (e.key === "r") {
      e.preventDefault();
      setRunStartOpen(true);
      return;
    }

    if (e.key === "m") {
      e.preventDefault();
      openContextMenuFor(document.querySelector(`[data-demo-row-id="${selectedId}"]`));
      return;
    }

    if (e.key === "Enter") {
      const row = DEMO_ROWS[selectedId];
      if (row?.rowType === "group" && (row.memberIds?.length ?? 0) > 0) {
        e.preventDefault();
        setView({ kind: "drill", groupId: row.id });
      }
    } else if (e.key === "Escape") {
      if (view.kind === "drill") {
        e.preventDefault();
        setView({ kind: "queue" });
      } else if (panelMode === "floating") {
        e.preventDefault();
        setPanelMode("icon");
      }
    } else if (e.key === "w") {
      e.preventDefault();
      cyclePanelMode();
    } else if (e.key === "c") {
      const row = DEMO_ROWS[selectedId];
      if (row?.rowType === "member" && row.containment !== "rejected") {
        e.preventDefault();
        toggleChecked(selectedId);
      }
    } else if (/^[1-4]$/.test(e.key)) {
      e.preventDefault();
      const keys = tabsFor(DEMO_ROWS[selectedId] ?? DEMO_ROWS["sep-maria"]);
      const next = keys[Number(e.key) - 1];
      if (next) setTab(next);
    } else if (["j", "k", "n", "ArrowDown", "ArrowUp"].includes(e.key)) {
      navigateRows(e);
    }
  }), [modalOpen, selectedId, view, panelMode, setPanelMode, cyclePanelMode, toggleChecked, setTab, navigateRows]);

  const selectedRow = DEMO_ROWS[selectedId];
  const row = withIdentity(selectedRow ?? DEMO_ROWS["sep-maria"]);

  const openExample = useCallback(
    (id: string) => {
      setShellView("queue");
      setFilter("all");
      setView({ kind: "queue" });
      setDay(DEMO_ROWS[id]?.enqueuedAt.slice(0, 10) ?? DEMO_DAY);
      select(id, DEMO_ROWS[id]?.wfLabel ?? DEFAULT_WORKFLOW);
    },
    [select],
  );

  return (
    <div ref={shortcuts}
      data-demo-theme={theme}
      style={
        { "--ds-toast-inset-bottom": "calc(var(--ds-h-bar) + var(--ds-space-loose))" } as CSSProperties
      }
      className="flex h-screen min-w-0 flex-col overflow-hidden bg-background text-foreground"
    >
      <ToastStack queue={queue}>
      <TooltipProvider>
      <DemoTopBar
        view={shellView}
        onView={setShellView}
        day={day}
        onDay={changeDay}
        onNavigate={navigateTo}
        tick={tick}
        theme={theme}
        onToggleTheme={toggleTheme}
        storage={storage}
        onStorage={setStorage}
        nav={{
          canBack: canGoBack(navHistory),
          canForward: canGoForward(navHistory),
          backTo: navBackTo,
          forwardTo: navForwardTo,
          onBack: () => travel("back"),
          onForward: () => travel("forward"),
        }}
      />

      <DemoStorageBanner storage={storage} onOpenSettings={() => setShellView("settings")} />

      {shellView === "settings" ? (
        <DemoSettingsPage storage={storage} initialSection={settingsSection} onBack={() => setShellView("queue")} />
      ) : shellView === "archive" ? (
        <DemoArchivePage
          onBack={() => setShellView("queue")}
          onOpenWorkflow={(label) => {
            setShellView("queue");
            changeWorkflow(label);
          }}
        />
      ) : shellView === "explorer" ? (
        <DemoExplorerPage onBack={() => setShellView("queue")} onOpenSettings={() => setShellView("settings")} />
      ) : shellView === "report" ? (
        <DemoActivityReportPage day={day} />
      ) : shellView === "kit" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <DemoUiKit />
        </div>
      ) : shellView === "catalog" ? (
        <DemoCatalogView onOpenExample={openExample} />
      ) : (
        <div className="flex min-h-0 flex-1">
          {panelMode === "sidebar" && (
            <DemoWorkflowSidebar
              mode={panelMode}
              onMode={setPanelMode}
              active={activeWorkflow}
              onActive={changeWorkflow}
              rows={dayRows}
            />
          )}

          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <DemoQueueToolbar
              sort={sort}
              onSort={setSort}
              selectMode={selectMode}
              onSelectMode={(on) => {
                setSelectMode(on);
                if (!on) setBulkIds(new Set());
              }}
              selectedIds={bulkIds}
              visibleIds={bulkCandidates.map((r) => r.id)}
              onSelectAll={() => setBulkIds(new Set(bulkCandidates.map((r) => r.id)))}
              onClearSelection={() => setBulkIds(new Set())}
              onBulk={(command, label) =>
                setBulkOutcome(runBulkCommand(bulkCandidates.filter((r) => bulkIds.has(r.id)), command, label, tick))
              }
              outcome={bulkOutcome}
              onDismissOutcome={() => setBulkOutcome(null)}
              onSelectRow={select}
              leading={
                <DemoWorkflowPanelToggle mode={panelMode} onMode={setPanelMode} active={activeWorkflow} rows={dayRows} />
              }
              runStart={<DemoRunStartButton onOpen={() => setRunStartOpen(true)} />}
              filters={<DemoStatusFilters counts={counts} active={filter} onSelect={setFilter} />}
            />

            <CommandResultFeed
              results={results}
              onDismiss={(id) => setResults((prev) => prev.filter((r) => r.id !== id))}
              onRefreshRow={(rowId, serverVersion) => {
                setRefreshedVersions((prev) => new Map(prev).set(rowId, serverVersion));
                setResults((prev) => prev.filter((r) => r.rowId !== rowId));
                select(rowId);
              }}
            />

            <div className="relative min-h-0 flex-1">
            <div className="grid h-full grid-cols-1 gap-[var(--ds-shell-inset)] p-[var(--ds-shell-inset)] min-[1180px]:grid-cols-[var(--ds-w-side-panel)_minmax(0,1fr)]">
              <DemoQueue
                rows={scopedRows}
                state={state}
                handlers={handlers}
                workflowLabel={activeWorkflow}
                day={day}
              />

              {selectedRow ? (
                <DemoLogPanel
                  row={row}
                  tab={tab}
                  onTab={setTab}
                  onSelect={select}
                  onOpenPanel={openPanel}
                  checkedIds={checkedIds}
                  onToggleChecked={toggleChecked}
                  onAction={runAction}
                  tick={tick}
                  liveCount={liveCount}
                />
              ) : (
                <Panel className="min-h-0">
                  <PanelBody className="grid place-items-center p-[var(--ds-space-page)]">
                    <EmptyState
                      icon={<PanelRight aria-hidden className={dsIcon.lg} />}
                      title="No run open"
                      description={`Pick a run from the ${activeWorkflow} queue and its logs, decisions, data and receipt open here. The run you had open belongs to a different workflow, so it closed when you switched.`}
                    />
                  </PanelBody>
                </Panel>
              )}
            </div>

              {panelMode === "floating" && (
                <DemoWorkflowWindow
                  mode={panelMode}
                  onMode={setPanelMode}
                  active={activeWorkflow}
                  onActive={changeWorkflow}
                  rows={dayRows}
                  opened={panelOpened}
                />
              )}
            </div>
          </main>
        </div>
      )}

      <DemoSessionPanel tick={tick} />

      <DemoRunStartSurfaces open={runStartOpen} onOpenChange={setRunStartOpen} panelWorkflowLabel={activeWorkflow} />

      <ConfirmCommandDialog
        pending={pending}
        onCancel={() => setPending(null)}
        onConfirm={(p) => {
          setPending(null);
          dispatchCommand(p.row, p.action);
        }}
      />

      <RenameRunDialog
        pending={pendingRename}
        onCancel={() => setPendingRename(null)}
        onConfirm={(p, name) => {
          setPendingRename(null);
          setRenames((prev) => new Map(prev).set(p.row.id, name));
          dispatchCommand({ ...p.row, displayName: name }, p.action);
          select(p.row.id);
        }}
      />
      </TooltipProvider>
      </ToastStack>
    </div>
  );
}

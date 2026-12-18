import { useCallback, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronsDown, Check, ListFilter, Maximize2, Minimize2, Search, X } from "lucide-react";
import { SURFACES, SurfaceTabs, type Surface } from "./SurfaceTabs.js";
import { LogLine } from "./LogLine";
import type { CollapsedLogEntry } from "@/components/hooks/useLogs";
import type { LogCategory, RunEvent } from "@/components/shared/types";
import { getLogCategory } from "@/components/shared/types";
import { isDebugLog } from "./log-display";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/notify";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export { SURFACES };

type LazySlot = ReactNode | (() => ReactNode);

interface LogStreamProps {
  headingSlot?: ReactNode;
  summarySlot?: ReactNode;
  actionsSlot?: ReactNode;
  logs: CollapsedLogEntry[];
  events?: RunEvent[];
  loading: boolean;
  eventsLoading?: boolean;
  logsOffline?: boolean;
  eventsOffline?: boolean;
  screenshotsSlot?: ReactNode;
  editDataSlot?: ReactNode;
  editDataAvailable?: boolean;
  viewDataSlot?: ReactNode;
  viewDataAvailable?: boolean;
  previewSlot?: LazySlot;
  previewHeaderSlot?: LazySlot;
  previewAvailable?: boolean;
  wrapPreview?: (children: ReactNode) => ReactNode;
  runControlsSlot?: ReactNode;
  footerRunLabel?: string;
  failureBanner?: ReactNode;
  sourceLabelOf?: (entry: CollapsedLogEntry) => string | undefined;
  initialTab?: string;
  maximized?: boolean;
  onToggleMaximize?: () => void;
}

type Category = "all" | "errors" | "fill" | "navigate" | "extract" | "debug" | "events";

type CategoryOption = { key: Category; label: string; categories: LogCategory[]; dot: string };
const CATEGORIES: [CategoryOption, ...CategoryOption[]] = [
  { key: "all", label: "All", categories: [], dot: "bg-muted-foreground" },
  { key: "errors", label: "Errors", categories: ["error"], dot: "bg-destructive" },
  { key: "fill", label: "Fill", categories: ["fill"], dot: "bg-log-cyan" },
  { key: "navigate", label: "Navigate", categories: ["navigate"], dot: "bg-log-slate" },
  { key: "extract", label: "Extract", categories: ["extract"], dot: "bg-ui-warning" },
  { key: "debug", label: "Debug", categories: ["debug"], dot: "bg-log-slate" },
  { key: "events", label: "Events", categories: [], dot: "bg-log-violet" },
];

const CATEGORY_KEYS = new Set<string>(CATEGORIES.map((c) => c.key));

export function parseInitialTab(tab: string | undefined): { surface: Surface; category: Category } {
  if (tab === "screenshots" || tab === "preview" || tab === "view-data" || tab === "edit-data") {
    return { surface: tab, category: "all" };
  }
  if (tab && CATEGORY_KEYS.has(tab)) {
    return { surface: "logs", category: tab as Category };
  }
  return { surface: "logs", category: "all" };
}

type LogFilter = ReturnType<typeof parseInitialTab> & { initialTab?: string };

export function resolveLogFilter(filter: LogFilter, initialTab: string | undefined, visible: readonly { key: Surface }[]) {
  const next = initialTab === filter.initialTab ? filter : { ...(initialTab ? parseInitialTab(initialTab) : filter), initialTab };
  return visible.some(item => item.key === next.surface) ? next : { ...next, surface: "logs" as const };
}

type DisplayItem =
  | { kind: "log"; entry: CollapsedLogEntry }
  | { kind: "event"; entry: RunEvent };

export function emptyStreamMessage(source?: "events" | "screenshots" | "edit-data" | "preview"): string {
  return source === "events" ? "No run events for this row" : "No log entries for this row";
}

export function buildLogStreamItemKey(item: DisplayItem): string {
  if (item.kind === "log") {
    return [
      "log",
      item.entry.itemId ?? "noItem",
      item.entry.runId ?? "noRun",
      item.entry.ts,
      item.entry.count ?? 1,
    ].join("-");
  }

  return [
    "evt",
    item.entry.type,
    item.entry.runId ?? "noRun",
    item.entry.currentItemId ?? "noItem",
    item.entry.timestamp ?? item.entry.ts ?? "noTs",
    item.entry.screenshotKind ?? item.entry.step ?? item.entry.system ?? "noKind",
    item.entry.screenshotLabel ?? item.entry.currentStep ?? "noLabel",
  ].join("-");
}

function renderMaybeFactory(node: LazySlot | undefined): ReactNode {
  return typeof node === "function" ? node() : node;
}

function displayItemTimestamp(item: DisplayItem): string {
  if (item.kind === "log") return item.entry.ts ?? "";
  return item.entry.timestamp ?? (typeof item.entry.ts === "number" ? new Date(item.entry.ts).toISOString() : "");
}

function displayItemText(item: DisplayItem): string {
  if (item.kind === "log") return item.entry.message ?? "";
  const e = item.entry;
  return [e.type, e.system, e.step, e.currentStep, e.currentItemId, e.screenshotLabel]
    .filter(Boolean)
    .join(" ");
}

export function mergeDisplayItems(logs: CollapsedLogEntry[], events: RunEvent[]): DisplayItem[] {
  const logItems = logs.map((entry) => ({ kind: "log" as const, entry }));
  const MERGE_DROPPED_EVENTS = new Set<string>(["step_change", "daemon_phase", "idle_signal"]);
  const eventItems = events
    .filter((entry) => !MERGE_DROPPED_EVENTS.has(entry.type))
    .map((entry) => ({ kind: "event" as const, entry }));
  const result: DisplayItem[] = [];
  const pending = eventItems.values();
  let event = pending.next().value;
  for (const log of logItems) {
    while (event && displayItemTimestamp(event) < displayItemTimestamp(log)) {
      result.push(event);
      event = pending.next().value;
    }
    result.push(log);
  }
  if (event) result.push(event);
  for (const remaining of pending) result.push(remaining);
  return result;
}

export function LogStream({
  headingSlot, summarySlot, actionsSlot, logs, events = [],
  loading: logsLoading, eventsLoading, logsOffline, eventsOffline,
  screenshotsSlot, editDataSlot, editDataAvailable, viewDataSlot, viewDataAvailable,
  previewSlot, previewHeaderSlot, previewAvailable,
  wrapPreview = children => children,
  runControlsSlot, footerRunLabel, failureBanner, sourceLabelOf,
  initialTab, maximized, onToggleMaximize,
}: LogStreamProps) {
  const [filter, setFilter] = useState<LogFilter>(() => ({ ...parseInitialTab(initialTab), initialTab }));
  const { category, surface } = filter;
  const [autoScroll, setAutoScroll] = useState(true);
  const [filterText, setFilterText] = useState("");
  const [searching, setSearching] = useState(false);
  const searchToggle = useRef<HTMLButtonElement>(null);
  function closeSearch() {
    setFilterText("");
    setSearching(false);
    searchToggle.current?.focus();
  }
  const scrollRef = useRef<HTMLDivElement>(null);
  const prevLenRef = useRef(0);

  const visibleSurfaces = useMemo(
    () =>
      SURFACES.filter(
        (s) =>
          (s.key !== "edit-data" || editDataAvailable) &&
          (s.key !== "view-data" || viewDataAvailable) &&
          (s.key !== "preview" || previewAvailable),
      ),
    [editDataAvailable, previewAvailable, viewDataAvailable],
  );

  const nextFilter = resolveLogFilter(filter, initialTab, visibleSurfaces);
  if (nextFilter !== filter) setFilter(nextFilter);

  const activeCategory = CATEGORIES.find(c => c.key === category) ?? CATEGORIES[0];
  const isLogs = surface === "logs";
  const previewVisible = surface === "preview";
  const nonDebugLogs = useMemo(() => logs.filter((l) => !isDebugLog(l)), [logs]);
  const debugLogs = useMemo(() => logs.filter(isDebugLog), [logs]);

  const displayed = useMemo<DisplayItem[]>(() => {
    if (!isLogs) return [];
    if (category === "events") {
      return events.map((e) => ({ kind: "event" as const, entry: e }));
    }
    if (category === "debug") {
      return debugLogs.map((l) => ({ kind: "log" as const, entry: l }));
    }
    if (category === "all") {
      return mergeDisplayItems(nonDebugLogs, events);
    }
    return nonDebugLogs
      .filter((l) => activeCategory.categories.includes(getLogCategory(l.level, l.message)))
      .map((l) => ({ kind: "log" as const, entry: l }));
  }, [isLogs, category, activeCategory, nonDebugLogs, debugLogs, events]);

  const visible = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return displayed;
    return displayed.filter((it) => displayItemText(it).toLowerCase().includes(q));
  }, [displayed, filterText]);

  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 30,
    overscan: 20,
  });
  const virtualItems = virtualizer.getVirtualItems();

  const attachLog = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    if (!node) return;
    const previous = prevLenRef.current;
    prevLenRef.current = visible.length;
    if (visible.length <= previous) return;
    if (!previous) node.scrollTop = node.scrollHeight;
    if (!autoScroll && previous) return;
    const frame = requestAnimationFrame(() => {
      virtualizer.scrollToIndex(visible.length - 1, { align: "end" });
    });
    return () => { cancelAnimationFrame(frame); scrollRef.current = null; };
  }, [visible.length, autoScroll, virtualizer]);

  const handleCopy = useCallback((text: string) => {
    void navigator.clipboard.writeText(text);
    toast.success("Copied to clipboard", { duration: 1500 });
  }, []);

  const id = useId();
  const includesEvents = category === "events" || category === "all";
  const loading = (category !== "events" && logsLoading) || (includesEvents && eventsLoading);
  const offline = (category !== "events" && logsOffline) || (includesEvents && eventsOffline);
  const previewHeader = previewVisible ? renderMaybeFactory(previewHeaderSlot) : undefined;
  const previewBody = previewVisible ? renderMaybeFactory(previewSlot) : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="relay-log-head">
        <div className="relay-log-row">
          {headingSlot}
          <div className="relay-log-tools">
            <SurfaceTabs id={id} surface={surface} visible={visibleSurfaces} select={next => {
              setFilter({ ...filter, surface: next }); setSearching(false); setFilterText("");
            }} />
            {isLogs && <DropdownMenu>
              <DropdownMenuTrigger type="button" aria-label={"Log category: " + activeCategory.label}
                title={"Log category: " + activeCategory.label} data-filtered={category !== "all"}>
                <ListFilter aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[10rem]">
                {CATEGORIES.map(c => (
                  <DropdownMenuItem key={c.key} onClick={() => setFilter({ ...filter, category: c.key })} className="gap-2">
                    <span aria-hidden className={cn("size-1.5 rounded-full", c.dot)} />
                    {c.label}
                    {c.key === category && <Check aria-hidden className="ml-auto size-3.5" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>}
            {onToggleMaximize && <button type="button" onClick={onToggleMaximize} aria-pressed={maximized}
              aria-label={maximized ? "Exit fullscreen" : "Maximize tab content"}
              title={maximized ? "Exit fullscreen" : "Maximize tab content"}>
              {maximized ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
            </button>}
            {isLogs && <button type="button" ref={searchToggle} aria-label="Search logs" title="Search logs"
              aria-expanded={searching} onClick={() => searching ? closeSearch() : setSearching(true)}>
              <Search aria-hidden />
            </button>}
            {actionsSlot}
          </div>
        </div>
        {isLogs && searching && <div className="relay-search-input" role="search">
          <Search aria-hidden />
          <input autoFocus value={filterText} onChange={e => setFilterText(e.target.value)}
            onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); closeSearch(); } }}
            placeholder="Search logs" aria-label="Filter log lines" />
          {!loading && !offline && filterText.trim() && <span role="status" className="text-xs text-ui-muted">
            {visible.length === 1 ? "1 match" : visible.length + " matches"}
          </span>}
          <button type="button" aria-label="Close search" onClick={closeSearch}><X aria-hidden /></button>
        </div>}
      </header>
      {!maximized && summarySlot}
      {failureBanner && <div className="shrink-0 border-b border-border px-4 py-2.5">{failureBanner}</div>}

      <div role="tabpanel" id={id + "panel"} aria-labelledby={id + surface} tabIndex={0}
        className="flex min-h-0 flex-1 flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-info">
      {isLogs && offline && <div role="status" className="px-4 py-2 text-xs text-ui-secondary">
        History disconnected. {displayed.length ? "Showing the last available entries." : "Waiting for a connection."}
      </div>}
      {previewVisible && wrapPreview(
        <>
          {previewHeader ? (
            <div className="shrink-0 border-b border-border bg-card/95 px-6 py-4 backdrop-blur">
              {previewHeader}
            </div>
          ) : null}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-b border-border bg-secondary/30">
            {previewBody ?? (
              <div className="px-6 py-4 text-sm text-muted-foreground">Preview is unavailable for this row.</div>
            )}
          </div>
        </>
      )}

      {surface === "screenshots" && (
        <div className="flex-1 overflow-y-auto border-b border-border">
          {screenshotsSlot ?? (
            <div className="px-6 py-4 text-sm text-muted-foreground">
              No screenshots captured for this run yet.
            </div>
          )}
        </div>
      )}

      {surface === "view-data" && (
        <div className="flex flex-1 overflow-y-auto border-b border-border">
          {viewDataSlot ?? (
            <div className="flex-1 px-6 py-4 text-sm text-muted-foreground">View Data is unavailable for this run.</div>
          )}
        </div>
      )}

      {surface === "edit-data" && (
        <div className="flex flex-1 overflow-y-auto border-b border-border">
          {editDataSlot ?? (
            <div className="flex-1 px-6 py-4 text-sm text-muted-foreground">Edit Data is unavailable for this run.</div>
          )}
        </div>
      )}

      <div
        ref={attachLog}
        className={cn("flex-1 overflow-y-auto border-b border-border py-3", !isLogs && "hidden")}
      >
        {offline && !displayed.length ? null : loading && visible.length === 0 ? (
          <div className="space-y-[6px] px-6 py-3">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3.5 py-[3px]">
                <div className="h-3 w-[72px] rounded bg-muted motion-safe:animate-pulse" />
                <div className="h-3.5 w-3.5 rounded bg-muted motion-safe:animate-pulse" />
                <div className="h-3 rounded bg-muted motion-safe:animate-pulse" style={{ width: `${100 + (i % 5) * 60}px` }} />
              </div>
            ))}
          </div>
        ) : visible.length === 0 && !loading ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
            {filterText.trim()
              ? `No lines match “${filterText.trim()}”`
              : emptyStreamMessage(category === "events" ? "events" : undefined)}
          </div>
        ) : (
          <div
            style={{
              height: virtualizer.getTotalSize(),
              position: "relative",
            }}
          >
            {virtualItems.map((virtualRow) => {
              const item = visible[virtualRow.index];
              if (!item) return null;
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  {item.kind === "log" ? (
                    <LogLine
                      entry={item.entry}
                      kind="log"
                      sourceLabel={sourceLabelOf?.(item.entry)}
                      isCurrent={
                        virtualRow.index === visible.length - 1 && item.entry.level === "step"
                      }
                      onCopy={handleCopy}
                    />
                  ) : (
                    <LogLine
                      entry={item.entry}
                      kind="event"
                      isCurrent={false}
                      onCopy={handleCopy}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      </div>
      <footer className="relay-log-footer">
        {isLogs && !offline && !filterText.trim() && <span className="sr-only" role="status">
          {loading ? "Loading run history…" : visible.length + " log entries"}
        </span>}
        {footerRunLabel && (
          <span
            className="truncate text-xs font-mono text-ui-muted"
            title={footerRunLabel}
          >
            {footerRunLabel}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {runControlsSlot}
          {isLogs && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setAutoScroll((v) => !v)}
                  aria-label={autoScroll ? "Disable auto-scroll" : "Enable auto-scroll"}
                  aria-pressed={autoScroll}
                  className={cn(
                    "h-8 w-8 inline-flex items-center justify-center rounded-md border cursor-pointer transition-colors outline-none",
                    "focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                    autoScroll
                      ? "bg-primary/10 text-primary border-primary/40 hover:bg-primary/15"
                      : "bg-secondary text-muted-foreground border-border hover:text-foreground hover:border-border/80",
                  )}
                >
                  <ChevronsDown className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {autoScroll ? "Auto-scroll on" : "Auto-scroll off"}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </footer>
    </div>
  );
}

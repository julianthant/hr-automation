import { useScopedState } from "@/components/hooks/useScopedState";
import { useCallback, useMemo, useRef, useState, type ComponentType, type SVGProps } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Eye,
  FlaskConical,
  Hourglass,
  ListChecks,
  LayoutDashboard,
  Minus,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  PictureInPicture2,
  Plus,
  RotateCw,
  Moon,
  Settings,
  ShieldCheck,
  Stethoscope,
  Sun,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { effectiveStatus, fmtElapsed, type DemoRow } from "./demo-data";
import {
  agoSeconds,
  appVersionTag,
  buildWorkflowCategoryGroups,
  DEMO_APP_VERSION,
  DEMO_APP_VERSION_PARTS,
  DEMO_WORKFLOW_LIST,
  DEMO_WORKFLOWS,
  fmtClockSec,
  plural,
  type DemoWorkflowCategory,
  type DemoWorkflowId,
} from "./demo-wire";
import {
  DEMO_PREFLIGHT,
  PREFLIGHT_ADVISORY_NOTE,
  preflightVerdict,
  runPreflight,
  type PreflightVerdict,
  type StorageMode,
} from "./demo-settings-wire";
import { DEMO_DAY, topLevelRowsForDay } from "./demo-days";
import {
  DEMO_SESSIONS,
  MAX_WORKER_SPAWN,
  WORKER_SPAWN_WORKFLOWS,
  planWorkerSpawn,
  type BrowserHealth,
  type DemoBrowser,
  type DemoSession,
  type SessionPhase,
  type WorkerSpawnResult,
} from "./demo-workers-wire";
import {
  DemoDateNav,
  DemoNotificationBell,
  DemoSearchControl,
  type DemoNavigateTo,
} from "./DemoTopBarSurfaces";
import { PROPOSED_STATUS, type ProposedStatus } from "./demo-status";
import { toolbarControl } from "./DemoBulkBar";
import {
  Badge,
  Button,
  DEMO_THEME_LABEL,
  DS_STATUS,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  Field,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  type DemoTheme,
  dsBorder,
  dsElev,
  dsClip,
  dsFocus,
  dsIcon,
  dsLayer,
  dsMotion,
  dsRadius,
  dsSize,
  dsSurface,
  dsText,
} from "./demo-ui";

const NOOP = () => {};

export type StatusBucket = "all" | "needsYou" | ProposedStatus;

export const DEFAULT_WORKFLOW = DEMO_WORKFLOWS["oath-signature"].label;

export function topLevelRows(day: string = DEMO_DAY): DemoRow[] {
  return topLevelRowsForDay(day);
}

export function rowsForWorkflow(rows: DemoRow[], workflow: string): DemoRow[] {
  return rows.filter((r) => r.wfLabel === workflow);
}

export function rowInBucket(row: DemoRow, bucket: StatusBucket): boolean {
  if (bucket === "all") return true;
  const s = effectiveStatus(row);
  if (bucket === "needsYou") return s === "waiting" || s === "parked";
  return s === bucket;
}

export function countRowsByWorkflow(rows: DemoRow[]): Map<string, Record<StatusBucket, number>> {
  const out = new Map<string, Record<StatusBucket, number>>();
  for (const row of rows) {
    let counts = out.get(row.wfLabel);
    if (!counts) {
      counts = countRows([]);
      out.set(row.wfLabel, counts);
    }
    const s = effectiveStatus(row);
    counts.all += 1;
    counts[s] += 1;
    if (s === "waiting" || s === "parked") counts.needsYou += 1;
  }
  return out;
}

export function railEntryCounts(counts: Record<StatusBucket, number> | undefined): { active: number; total: number } {
  if (!counts) return { active: 0, total: 0 };
  return { active: counts.queued + counts.running, total: counts.all };
}

export function attentionAcrossWorkflows(rows: DemoRow[]): { active: number; all: number } {
  const totals = countRows(rows);
  return { active: totals.queued + totals.running, all: totals.all };
}

export function countRows(rows: DemoRow[]): Record<StatusBucket, number> {
  const out: Record<StatusBucket, number> = {
    all: 0,
    needsYou: 0,
    queued: 0,
    running: 0,
    waiting: 0,
    parked: 0,
    verifiedDone: 0,
    doneWarnings: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const r of rows) {
    const s = effectiveStatus(r);
    out.all += 1;
    out[s] += 1;
    if (s === "waiting" || s === "parked") out.needsYou += 1;
  }
  return out;
}

export type DemoShellView = "queue" | "catalog" | "kit" | "settings" | "archive" | "explorer" | "report";

const SWITCHER_VIEWS = ["queue", "archive", "explorer", "report"] as const;

const SHELL_VIEW_LABEL: Record<(typeof SWITCHER_VIEWS)[number], string> = {
  queue: "Dashboard",
  archive: "Archive",
  explorer: "Explorer",
  report: "Activity",
};

const DEMO_SURFACES: { key: DemoShellView; label: string; note: string }[] = [
  { key: "catalog", label: "Row & panel catalog", note: "every row variant and panel kind, named" },
  { key: "kit", label: "Design system", note: "every primitive in every state" },
];

function DemoDoctorPopover({ tick }: { tick: number }) {
  const [checks, setChecks] = useState(DEMO_PREFLIGHT);
  const verdict = preflightVerdict(checks);
  const failing = checks.filter((c) => c.verdict === "fail").length;
  const warning = checks.filter((c) => c.verdict === "warning").length;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          size="sm"
          label={
            verdict === "pass"
              ? "Preflight — every check passes"
              : `Preflight — ${failing} failing, ${warning} warning`
          }
          icon={<Stethoscope aria-hidden className={dsIcon.md} />}
          className={cn(
            verdict === "fail" && "text-[color:var(--ds-danger)]",
            verdict === "warning" && "text-[color:var(--ds-status-waiting-fg)]",
          )}
        />
      </PopoverTrigger>
      <PopoverContent title="Preflight" description={PREFLIGHT_ADVISORY_NOTE} width="lg" side="bottom" align="end">
        <div className="flex flex-col gap-[var(--ds-space-base)]">
          {checks.map((check) => (
            <div key={check.id} className="flex min-w-0 flex-col gap-[var(--ds-space-hair)]">
              <div className="flex min-w-0 items-center gap-[var(--ds-space-snug)]">
                <Badge tone={PREFLIGHT_TONE[check.verdict]}>{check.verdict}</Badge>
                <span className={cn(dsText.ui, "min-w-0 truncate font-medium text-[color:var(--ds-fg)]")}>{check.label}</span>
                <span className={cn(dsText.micro, dsText.nums, "ml-auto shrink-0 text-[color:var(--ds-fg-faint)]")}>
                  {check.checkedAt}
                </span>
              </div>
              <span className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>{check.detail}</span>
              {check.blocks.length > 0 && (
                <span className={cn(dsText.meta, "text-[color:var(--ds-status-waiting-fg)]")}>
                  Blocks: {check.blocks.join(" · ")}
                </span>
              )}
              {check.remediation && (
                <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>Fix: {check.remediation}</span>
              )}
            </div>
          ))}
          <Button
            size="sm"
            variant="secondary"
            icon={<ListChecks aria-hidden className={dsIcon.md} />}
            onClick={() => setChecks(runPreflight(fmtClockSec(agoSeconds(-tick))))}
          >
            Run doctor again
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const PREFLIGHT_TONE: Record<PreflightVerdict, "success" | "warning" | "danger"> = {
  pass: "success",
  warning: "warning",
  fail: "danger",
};

function DemoSurfacesPopover({
  view,
  onView,
  storage,
  onStorage,
}: {
  view: DemoShellView;
  onView: (v: DemoShellView) => void;
  storage: StorageMode;
  onStorage: (mode: StorageMode) => void;
}) {
  const onScaffold = view === "catalog" || view === "kit";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          size="sm"
          label="Demo surfaces — synthetic data"
          aria-pressed={onScaffold}
          icon={<FlaskConical aria-hidden className={dsIcon.md} />}
          className={cn(onScaffold && "bg-[var(--ds-surface-3)] text-[color:var(--ds-fg)]")}
        />
      </PopoverTrigger>
      <PopoverContent title="Demo surfaces" description="Synthetic scaffolding — not product chrome." width="md" side="bottom" align="end">
        <div className="flex flex-col gap-[var(--ds-space-base)]">
          <div className="flex flex-col gap-[var(--ds-space-hair)]">
            {DEMO_SURFACES.map((surface) => (
              <button
                key={surface.key}
                type="button"
                aria-current={view === surface.key ? "page" : undefined}
                onClick={() => onView(surface.key)}
                className={cn(
                  "flex min-w-0 flex-col rounded-[var(--ds-radius-md)] px-[var(--ds-space-base)] py-[var(--ds-space-snug)] text-left",
                  dsFocus,
                  dsMotion.fast,
                  view === surface.key
                    ? "bg-[var(--ds-surface-selected)] text-[color:var(--ds-fg)]"
                    : "text-[color:var(--ds-fg-secondary)] hover:bg-[var(--ds-surface-3)]",
                )}
              >
                <span className={cn(dsText.ui, "font-medium")}>{surface.label}</span>
                <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>{surface.note}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-[var(--ds-space-snug)] border-t border-[color:var(--ds-border-subtle)] pt-[var(--ds-space-base)]">
            <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
              Which storage snapshot the mock server returns.
            </span>
            <span className="flex items-center gap-[var(--ds-space-tight)]">
              <Button
                size="sm"
                variant={storage === "read-write" ? "primary" : "outline"}
                aria-pressed={storage === "read-write"}
                onClick={() => onStorage("read-write")}
              >
                Healthy
              </Button>
              <Button
                size="sm"
                variant={storage === "read-only-degraded" ? "danger" : "outline"}
                aria-pressed={storage === "read-only-degraded"}
                onClick={() => onStorage("read-only-degraded")}
              >
                Degraded
              </Button>
            </span>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export interface DemoNavControls {
  canBack: boolean;
  canForward: boolean;
  backTo?: string;
  forwardTo?: string;
  onBack: () => void;
  onForward: () => void;
}

function DemoNavHistoryControls({ nav }: { nav: DemoNavControls }) {
  return (
    <span className="flex shrink-0 items-center gap-[var(--ds-space-hair)]">
      <IconButton
        size="sm"
        label="Back"
        title={nav.backTo ? `Back to ${nav.backTo}` : "Back — nowhere to go yet"}
        disabled={!nav.canBack}
        onClick={nav.onBack}
        icon={<ArrowLeft aria-hidden className={dsIcon.md} />}
      />
      <IconButton
        size="sm"
        label="Forward"
        title={nav.forwardTo ? `Forward to ${nav.forwardTo}` : "Forward — nowhere to go yet"}
        disabled={!nav.canForward}
        onClick={nav.onForward}
        icon={<ArrowRight aria-hidden className={dsIcon.md} />}
      />
    </span>
  );
}

export function DemoTopBar({
  view,
  onView,
  day,
  onDay,
  onNavigate,
  tick,
  theme,
  onToggleTheme,
  storage,
  onStorage,
  nav,
}: {
  view: DemoShellView;
  onView: (v: DemoShellView) => void;
  day: string;
  onDay: (day: string) => void;
  onNavigate: DemoNavigateTo;
  tick: number;
  theme: DemoTheme;
  onToggleTheme: () => void;
  storage: StorageMode;
  onStorage: (mode: StorageMode) => void;
  nav: DemoNavControls;
}) {
  return (
    <header
      className={cn(
        "flex shrink-0 items-center border-b",
        dsSize.hTopbar,
        dsBorder.base,
        dsSurface.card,
        "gap-[var(--ds-space-cozy)] px-[var(--ds-shell-inset)]",
      )}
    >
      <div className="flex shrink-0 items-center gap-[var(--ds-space-base)]">
        <span
          aria-hidden
          className={cn("flex items-center justify-center", dsRadius.md, "size-[var(--ds-h-sm)] bg-[var(--ds-accent-quiet)]")}
        >
          <ShieldCheck className={cn(dsIcon.md, "text-[color:var(--ds-accent-mark)]")} />
        </span>
        <h1 className={cn(dsText.ui, dsText.flush, "font-semibold text-[color:var(--ds-fg)]")}>HR Automation</h1>
      </div>

      <DemoNavHistoryControls nav={nav} />

      <div
        className={cn(
          "inline-flex shrink-0 border p-[var(--ds-space-hair)]",
          dsRadius.md,
          dsBorder.base,
          "bg-[var(--ds-surface-2)]",
        )}
      >
        {SWITCHER_VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => onView(v)}
            className={cn(
              "inline-flex cursor-pointer items-center px-[var(--ds-space-base)]",
              "h-[var(--ds-h-sm)]",
              dsRadius.sm,
              dsText.meta,
              dsFocus,
              dsMotion.fast,
              view === v
                ? "bg-[var(--ds-surface-3)] font-semibold text-[color:var(--ds-fg)]"
                : "font-medium text-[color:var(--ds-fg-muted)] hover:text-[color:var(--ds-fg)]",
            )}
          >
            {SHELL_VIEW_LABEL[v]}
          </button>
        ))}
      </div>

      <DemoSearchControl onNavigate={onNavigate} />

      <DemoDateNav day={day} onDay={onDay} />

      <span className="flex shrink-0 items-center gap-[var(--ds-space-hair)]">
        <DemoDoctorPopover tick={tick} />
        <DemoNotificationBell onNavigate={onNavigate} tick={tick} />
        <IconButton
          size="sm"
          label={`Switch to ${DEMO_THEME_LABEL[theme === "dark" ? "light" : "dark"]}`}
          onClick={onToggleTheme}
          icon={
            theme === "dark" ? (
              <Sun aria-hidden className={dsIcon.md} />
            ) : (
              <Moon aria-hidden className={dsIcon.md} />
            )
          }
        />
        <DemoSurfacesPopover view={view} onView={onView} storage={storage} onStorage={onStorage} />
        <IconButton
          size="sm"
          label="Settings"
          aria-pressed={view === "settings"}
          onClick={() => onView("settings")}
          icon={<Settings aria-hidden className={dsIcon.md} />}
          className={cn(view === "settings" && "bg-[var(--ds-surface-3)] text-[color:var(--ds-fg)]")}
        />
      </span>
    </header>
  );
}

const RAIL_NOTES: Partial<Record<string, string>> = {};

const RAIL_GROUPS: { label: DemoWorkflowCategory; entries: { label: string; note?: string }[] }[] =
  buildWorkflowCategoryGroups().map((g) => ({
    label: g.label,
    entries: g.workflows.map((w) => ({ label: w.label, note: RAIL_NOTES[w.label] })),
  }));

const WORKFLOW_CODE: Record<string, string> = Object.fromEntries(DEMO_WORKFLOW_LIST.map((w) => [w.label, w.code]));

export type WorkflowPanelMode = "floating" | "icon" | "sidebar";

const PANEL_MODE_CYCLE: WorkflowPanelMode[] = ["floating", "icon", "sidebar"];

export const WORKFLOW_PANEL_MODE_LABEL: Record<WorkflowPanelMode, string> = {
  floating: "floating window",
  icon: "icon",
  sidebar: "sidebar",
};

const PANEL_MODE_STORAGE_KEY = "rebuild-demo.workflow-panel";
const WORKFLOW_PANEL_ID = "demo-workflow-panel";
const WORKFLOW_PANEL_TOGGLE_ID = "demo-workflow-panel-toggle";

function readStoredPanelMode(): WorkflowPanelMode {
  if (typeof window === "undefined") return "floating";
  try {
    const stored = window.localStorage.getItem(PANEL_MODE_STORAGE_KEY);
    return PANEL_MODE_CYCLE.find((m) => m === stored) ?? "floating";
  } catch {
    return "floating";
  }
}

export function useWorkflowPanelMode(): {
  mode: WorkflowPanelMode;
  setMode: (mode: WorkflowPanelMode) => void;
  cycleMode: () => void;
  opened: boolean;
} {
  const [mode, setModeState] = useState<WorkflowPanelMode>(readStoredPanelMode);
  const [opened, setOpened] = useState(false);

  const setMode = useCallback((next: WorkflowPanelMode) => {
    setOpened(true);
    setModeState(next);
    try {
      window.localStorage.setItem(PANEL_MODE_STORAGE_KEY, next);
    } catch (ignored) { void ignored; }
  }, []);

  const cycleMode = useCallback(() => {
    setMode(PANEL_MODE_CYCLE[(PANEL_MODE_CYCLE.indexOf(mode) + 1) % PANEL_MODE_CYCLE.length] ?? mode);
  }, [mode, setMode]);

  return { mode, setMode, cycleMode, opened };
}

interface PanelModeProps {
  mode: WorkflowPanelMode;
  onMode: (mode: WorkflowPanelMode) => void;
}

function WorkflowPanelControls({ mode, onMode }: PanelModeProps) {
  return (
    <span className="flex shrink-0 items-center gap-[var(--ds-space-hair)]">
      {mode === "sidebar" ? (
        <IconButton
          size="sm"
          label="Float the Workflow Panel"
          onClick={() => onMode("floating")}
          icon={<PictureInPicture2 aria-hidden className={dsIcon.md} />}
        />
      ) : (
        <IconButton
          size="sm"
          label="Dock the Workflow Panel as a sidebar"
          onClick={() => onMode("sidebar")}
          icon={<PanelLeft aria-hidden className={dsIcon.md} />}
        />
      )}
      <IconButton
        size="sm"
        label="Minimise the Workflow Panel to an icon"
        onClick={() => onMode("icon")}
        icon={<Minus aria-hidden className={dsIcon.md} />}
      />
    </span>
  );
}

export function DemoWorkflowPanelToggle({
  mode,
  onMode,
  active,
  rows,
}: PanelModeProps & {
  active: string;
  rows: DemoRow[];
}) {
  const { active: dayActive, all } = useMemo(() => attentionAcrossWorkflows(rows), [rows]);
  const showing = mode !== "icon";
  const code = WORKFLOW_CODE[active] ?? "";
  const scope = `${dayActive} of ${plural(all, "row")} across every workflow are queued or running today`;
  return (
    <button
      id={WORKFLOW_PANEL_TOGGLE_ID}
      type="button"
      aria-expanded={showing}
      aria-controls={mode === "floating" ? WORKFLOW_PANEL_ID : undefined}
      aria-label={`Workflow Panel — ${active}${showing ? `, ${WORKFLOW_PANEL_MODE_LABEL[mode]}` : ", minimised"}. ${scope}`}
      title={`Workflow Panel — ${active} (${code})\n${scope}\nThe Status Bar's Needs you pill is attention, not this count\nw cycles floating · icon · sidebar`}
      onClick={() => onMode(showing ? "icon" : "floating")}
      className={cn(
        toolbarControl(),
        dsMotion.fast,
        "active:translate-y-px",
        showing
          ? cn(dsBorder.loud, "bg-[var(--ds-surface-selected)] font-semibold text-[color:var(--ds-fg)]")
          : cn(dsBorder.strong, dsSurface.card, "text-[color:var(--ds-fg-muted)] hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)]"),
      )}
    >
      {showing ? (
        <PanelLeftClose aria-hidden className={dsIcon.sm} />
      ) : (
        <PanelLeftOpen aria-hidden className={dsIcon.sm} />
      )}
      <span className={dsText.nums}>{code}</span>
      <span aria-hidden className={cn("mx-[var(--ds-space-hair)] h-4 w-px shrink-0", "bg-[var(--ds-border-loud)]")} />
      <span
        className={cn(
          dsText.nums,
          "shrink-0 tabular-nums",
          dsMotion.base,
          dayActive > 0
            ? "font-semibold text-[color:var(--ds-status-waiting-fg)]"
            : "text-[color:var(--ds-fg-faint)]",
        )}
      >
        {dayActive}
      </span>
    </button>
  );
}

function WorkflowEntryList({
  active,
  onActive,
  rows,
}: {
  active: string;
  onActive: (label: string) => void;
  rows: DemoRow[];
}) {
  const counts = useMemo(() => countRowsByWorkflow(rows), [rows]);

  const entry = (label: string, active: number, total: number, on: boolean, note?: string) => (
    <button
      type="button"
      aria-current={on ? "page" : undefined}
      title={note}
      onClick={() => onActive(label)}
      className={cn(
        "group flex w-full cursor-pointer items-stretch text-left",
        "gap-[var(--ds-space-base)] pl-[var(--ds-space-tight)] pr-[var(--ds-space-base)]",
        dsSize.hRow,
        dsRadius.md,
        dsFocus,
        dsMotion.base,
        on ? "bg-[var(--ds-surface-selected)]" : "hover:bg-[var(--ds-surface-3)]",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "my-[var(--ds-space-snug)] w-[var(--ds-border-w-rail)] rounded-r-full",
          dsMotion.base,
          on ? "bg-[var(--ds-ring)]" : "bg-transparent group-hover:bg-[var(--ds-border-loud)]",
        )}
      />
      <span className="flex min-w-0 flex-1 items-center">
        <span
          className={cn(
            dsText.ui,
            "truncate",
            on ? "font-semibold text-[color:var(--ds-fg)]" : "font-medium text-[color:var(--ds-fg-secondary)]",
          )}
        >
          {label}
        </span>
      </span>
      <span
        title={`${label}: ${active} active (queued or running) of ${total} row${total === 1 ? "" : "s"} today`}
        aria-label={`${active} active of ${total} in ${label}`}
        className={cn(dsText.meta, dsText.nums, "flex shrink-0 items-center justify-end gap-[var(--ds-space-hair)]")}
      >
        <span
          className={
            active === 0
              ? "text-[color:var(--ds-fg-faint)]"
              : "font-semibold text-[color:var(--ds-status-waiting-fg)]"
          }
        >
          {active}
        </span>
        <span aria-hidden className="text-[color:var(--ds-fg-faint)]">│</span>
        <span
          className={
            total === 0
              ? "text-[color:var(--ds-fg-faint)]"
              : on
                ? "font-semibold text-[color:var(--ds-fg)]"
                : "text-[color:var(--ds-fg-secondary)]"
          }
        >
          {total}
        </span>
      </span>
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto py-[var(--ds-space-cozy)]">
      <div
        className={cn(
          dsText.caps,
          "flex items-center justify-end gap-[var(--ds-space-hair)] px-[var(--ds-space-cozy)] pb-[var(--ds-space-snug)] text-[color:var(--ds-fg-muted)]",
        )}
      >
        <span>active</span>
        <span aria-hidden className="text-[color:var(--ds-fg-faint)]">│</span>
        <span>all</span>
      </div>
      {RAIL_GROUPS.map((g) => (
        <div key={g.label} className="pb-[var(--ds-space-cozy)]">
          <div className={cn(dsText.caps, "px-[var(--ds-space-cozy)] pb-[var(--ds-space-snug)] text-[color:var(--ds-fg-muted)]")}>
            {g.label}
          </div>
          <ul className="flex flex-col gap-px px-[var(--ds-space-snug)]">
            {g.entries.map((e) => {
              const pair = railEntryCounts(counts.get(e.label));
              return (
                <li key={e.label}>{entry(e.label, pair.active, pair.total, active === e.label, e.note)}</li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function WorkflowPanelHeader({ mode, onMode }: PanelModeProps) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center border-b",
        dsSize.hBar,
        dsBorder.subtle,
        "gap-[var(--ds-space-base)] pl-[var(--ds-space-cozy)] pr-[var(--ds-space-snug)]",
      )}
    >
      <span className={cn(dsText.caps, "min-w-0 flex-1 truncate text-[color:var(--ds-fg-muted)]")}>Workflow Panel</span>
      <WorkflowPanelControls mode={mode} onMode={onMode} />
    </div>
  );
}

interface WorkflowPanelProps extends PanelModeProps {
  active: string;
  onActive: (label: string) => void;
  rows: DemoRow[];
}

export function DemoWorkflowSidebar({ mode, onMode, active, onActive, rows }: WorkflowPanelProps) {
  return (
    <nav
      aria-label="Workflow Panel"
      className={cn("flex min-h-0 shrink-0 flex-col border-r", dsSize.wRail, dsBorder.base, dsSurface.card)}
    >
      <WorkflowPanelHeader mode={mode} onMode={onMode} />
      <WorkflowEntryList active={active} onActive={onActive} rows={rows} />
    </nav>
  );
}

export function DemoWorkflowWindow({
  mode,
  onMode,
  active,
  onActive,
  rows,
  opened,
}: WorkflowPanelProps & { opened: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useCallback((node: HTMLDivElement | null) => {
    ref.current = node;
    if (!node) return;
    if (opened) node.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || node.contains(target)) return;
      if (document.getElementById(WORKFLOW_PANEL_TOGGLE_ID)?.contains(target)) return;
      onMode("icon");
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => { ref.current = null; document.removeEventListener("pointerdown", onDown, true); };
  }, [onMode, opened]);

  const leave = useCallback(
    (next: WorkflowPanelMode) => {
      if (ref.current?.contains(document.activeElement)) {
        document.getElementById(WORKFLOW_PANEL_TOGGLE_ID)?.focus();
      }
      onMode(next);
    },
    [onMode],
  );

  return (
    <div
      ref={panelRef}
      id={WORKFLOW_PANEL_ID}
      role="dialog"
      aria-label="Workflow Panel"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          leave("icon");
          return;
        }
        if (e.key !== "Tab") return;
        const focusable = Array.from(
          ref.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [],
        );
        if (focusable.length === 0) return;
        const edge = e.shiftKey ? focusable[0] : focusable[focusable.length - 1];
        if (document.activeElement !== edge) return;
        e.preventDefault();
        (e.shiftKey ? focusable[focusable.length - 1] : focusable[0])?.focus();
      }}
      className={cn(
        "absolute left-[var(--ds-space-cozy)] flex flex-col overflow-hidden border",
        "inset-y-[var(--ds-space-cozy)]",
        dsSize.wRail,
        dsLayer.menu,
        dsRadius.lg,
        dsElev.high,
        dsMotion.enter,
        "origin-top-left border-[color:var(--ds-border-strong)] bg-[var(--ds-surface-overlay)]",
        opened && "starting:-translate-y-1 starting:scale-[0.985] starting:opacity-0",
      )}
    >
      <WorkflowPanelHeader mode={mode} onMode={leave} />
      <WorkflowEntryList active={active} onActive={onActive} rows={rows} />
    </div>
  );
}

const STATUS_PILL_ORDER: ProposedStatus[] = [
  "queued",
  "running",
  "waiting",
  "parked",
  "verifiedDone",
  "doneWarnings",
  "failed",
  "cancelled",
];

const statusPillTone = (s: ProposedStatus): string => DS_STATUS[s].soloTone;

export function DemoStatusFilters({
  counts,
  active,
  onSelect,
}: {
  counts: Record<StatusBucket, number>;
  active: StatusBucket;
  onSelect: (b: StatusBucket) => void;
}) {
  const scope = (
    key: StatusBucket,
    label: string,
    Icon: ComponentType<SVGProps<SVGSVGElement>>,
    tone: string,
    title: string,
    edge: "start" | "end",
  ) => {
    const on = active === key;
    return (
      <button
        key={key}
        type="button"
        aria-pressed={on}
        title={title}
        onClick={() => onSelect(on ? "all" : key)}
        className={cn(
          "inline-flex h-[var(--ds-h-toolbar)] shrink-0 cursor-pointer items-center border",
          "gap-[var(--ds-space-tight)] px-[var(--ds-space-base)]",
          edge === "start" ? "rounded-l-[var(--ds-radius-md)] border-r-0" : "rounded-r-[var(--ds-radius-md)]",
          dsBorder.base,
          dsText.meta,
          dsText.flush,
          dsFocus,
          dsMotion.fast,
          on
            ? "bg-[var(--ds-surface-3)] font-semibold text-[color:var(--ds-fg)]"
            : cn("bg-[var(--ds-surface-2)] font-medium text-[color:var(--ds-fg-muted)] hover:text-[color:var(--ds-fg)]"),
        )}
      >
        <Icon aria-hidden className={cn(dsIcon.sm, "shrink-0", tone)} />
        {label}
        <span className={dsText.nums}>{counts[key]}</span>
      </button>
    );
  };

  const statusPill = (s: ProposedStatus) => {
    const on = active === s;
    const n = counts[s];
    const empty = n === 0 && !on;
    const spec = PROPOSED_STATUS[s];
    const Icon = spec.icon;
    return (
      <button
        key={s}
        type="button"
        aria-pressed={on}
        aria-label={`${spec.label} — ${n}`}
        title={spec.meaning}
        onClick={() => onSelect(on ? "all" : s)}
        className={cn(
          "inline-flex shrink-0 cursor-pointer items-center border",
          "h-[var(--ds-h-toolbar)] gap-[var(--ds-space-snug)] px-[var(--ds-space-base)]",
          empty && "border-transparent",
          dsRadius.md,
          dsText.meta,
          dsText.flush,
          dsFocus,
          dsMotion.fast,
          on
            ? cn(dsBorder.loud, "bg-[var(--ds-surface-selected)] font-semibold text-[color:var(--ds-fg)]")
            : empty
              ? "text-[color:var(--ds-fg-faint)] hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg-muted)]"
              : cn(dsBorder.base, dsSurface.card, "text-[color:var(--ds-fg-muted)] hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)]"),
        )}
      >
        <Icon
          aria-hidden
          className={cn(
            dsIcon.sm,
            "shrink-0",
            empty ? "text-[color:var(--ds-fg-faint)]" : statusPillTone(s),
            s === "running" && n > 0 && "animate-spin motion-reduce:animate-none",
          )}
        />
        {!empty && spec.label}
        <span className={dsText.nums}>{n}</span>
      </button>
    );
  };

  return (
    <div
      role="group"
      aria-label="Filter the queue by status"
      className="flex min-w-0 items-center gap-[var(--ds-space-tight)] overflow-x-auto"
    >
      <div
        className="inline-flex h-[var(--ds-h-toolbar)] shrink-0"
        role="group"
        aria-label="Scope the queue"
      >
        {scope("all", "All", LayoutDashboard, "text-[color:var(--ds-fg-muted)]", "Every row in this view", "start")}
        {scope(
          "needsYou",
          "Needs you",
          Eye,
          "text-[color:var(--ds-status-waiting-fg)]",
          "Waiting on you + Write parked — the two states that are stuck on a decision from you",
          "end",
        )}
      </div>
      {STATUS_PILL_ORDER.map(statusPill)}
    </div>
  );
}

const PHASE_TONE: Record<SessionPhase, { dot: string; label: string; text: string }> = {
  running: { dot: "bg-[var(--ds-success-fg)]", label: "Running", text: "text-[color:var(--ds-success-fg)]" },
  authenticating: {
    dot: "bg-[var(--ds-status-waiting-fg)] animate-pulse motion-reduce:animate-none",
    label: "Authenticating",
    text: "text-[color:var(--ds-status-waiting-fg)]",
  },
  idle: { dot: "bg-[var(--ds-fg-faint)]", label: "Idle", text: "text-[color:var(--ds-fg-muted)]" },
  keepalive: { dot: "bg-[var(--ds-info-fg)]", label: "Keep-alive", text: "text-[color:var(--ds-info-fg)]" },
  complete: { dot: "bg-[var(--ds-success-fg)] opacity-60", label: "Complete", text: "text-[color:var(--ds-fg-muted)]" },
  failed: { dot: "bg-[var(--ds-danger)]", label: "Failed", text: "text-[color:var(--ds-danger)]" },
};

const HEALTH_TONE: Record<BrowserHealth, { cls: string; icon: typeof Activity; label: string }> = {
  healthy: {
    cls: "border-[color:var(--ds-recess-border)] bg-[var(--ds-recess-bg)] text-[color:var(--ds-recess-fg-quiet)]",
    icon: CheckCircle2,
    label: "Ready",
  },
  unknown: {
    cls: "border-[color:var(--ds-border-subtle)] bg-transparent text-[color:var(--ds-fg-faint)]",
    icon: CircleHelp,
    label: "Not checked",
  },
  refreshing: {
    cls: "border-[color:var(--ds-info-border)] bg-[var(--ds-info-bg)] text-[color:var(--ds-info-fg)]",
    icon: RotateCw,
    label: "Refreshing",
  },
  unhealthy: {
    cls: "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)] text-[color:var(--ds-status-waiting-fg)]",
    icon: AlertTriangle,
    label: "Unhealthy",
  },
  failed: {
    cls: "border-[color:var(--ds-danger-border)] bg-[var(--ds-danger-quiet)] text-[color:var(--ds-danger)]",
    icon: AlertTriangle,
    label: "Failed",
  },
  paused: {
    cls: "border-[color:var(--ds-status-parked-border)] bg-[var(--ds-status-parked-bg)] text-[color:var(--ds-status-parked-fg)]",
    icon: Pause,
    label: "Paused",
  },
};

function BrowserTile({ b, span }: { b: DemoBrowser; span?: boolean }) {
  const tone = HEALTH_TONE[b.health];
  const Icon = tone.icon;
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("relative", span && "col-span-2")}>
      <div
        role="button"
        tabIndex={0}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${b.label} — ${tone.label} · ${b.url}\nRight-click (two-finger click) for browser actions`}
        onContextMenu={(e) => {
          e.preventDefault();
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className={cn(
          "flex w-full min-w-0 cursor-pointer flex-col border",
          "gap-[var(--ds-space-hair)] px-[var(--ds-space-base)] py-[var(--ds-space-tight)]",
          dsRadius.md,
          dsFocus,
          dsMotion.base,
          tone.cls,
          open && "border-[color:var(--ds-border-loud)]",
        )}
      >
        <span className={cn(dsText.caps, "flex items-center gap-[var(--ds-space-tight)]")}>
          <Icon aria-hidden className={cn(dsIcon.sm, "shrink-0", b.health === "refreshing" && "animate-spin motion-reduce:animate-none")} />
          {b.label}
        </span>
        <span className={cn(dsText.micro, "truncate opacity-80")}>{tone.label}</span>
      </div>
      {open && (
        <div
          role="menu"
          className={cn(
            "absolute bottom-full left-0 mb-[var(--ds-space-tight)] w-44 overflow-hidden border py-[var(--ds-space-tight)]",
            dsLayer.menu,
            dsRadius.md,
            dsBorder.base,
            "bg-[var(--ds-surface-overlay)]",
            dsElev.mid,
          )}
        >
          {["Peek (live screenshot)", "Check now", "Bring to front", "Refresh page", "Reopen tab", b.health === "paused" ? "Resume auto-recovery" : "Pause auto-recovery"].map(
            (item, i) => (
              <button
                key={item}
                type="button"
                role="menuitem"
                onClick={() => setOpen(false)}
                className={cn(
                  "flex w-full cursor-pointer items-center text-left",
                  "gap-[var(--ds-space-snug)] px-[var(--ds-space-cozy)] py-[var(--ds-space-tight)]",
                  dsText.body,
                  dsMotion.fast,
                  "text-[color:var(--ds-fg-secondary)] outline-none",
                  "hover:bg-[var(--ds-surface-3)] hover:text-[color:var(--ds-fg)] focus-visible:bg-[var(--ds-surface-3)]",
                  (i === 1 || i === 5) && cn("border-t", dsBorder.subtle),
                )}
              >
                {i === 0 && <Camera aria-hidden className={dsIcon.sm} />}
                {item}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

const capacityChip = (full: boolean): string =>
  cn(
    "inline-flex shrink-0 items-center border text-ellipsis",
    dsClip.token,
    "h-[var(--ds-h-xs)] gap-[var(--ds-space-tight)] px-[var(--ds-space-snug)]",
    dsRadius.sm,
    dsText.micro,
    full
      ? "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)] text-[color:var(--ds-status-waiting-fg)]"
      : "border-[color:var(--ds-recess-border)] bg-[var(--ds-recess-bg)] text-[color:var(--ds-recess-fg-quiet)]",
  );

function SessionCard({ s, tick }: { s: DemoSession; tick: number }) {
  const tone = PHASE_TONE[s.phase];
  const inFlight = s.phase === "running";

  if (s.crashed) {
    return (
      <article
        className={cn(
        "flex shrink-0 flex-col border",
          "w-[var(--ds-w-session-card)] gap-[var(--ds-space-tight)] p-[var(--ds-space-base)]",
          dsRadius.lg,
          "border-[color:var(--ds-danger-border)] bg-[var(--ds-danger-quiet)]",
        )}
      >
        <div className="flex items-center gap-[var(--ds-space-base)]">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-[var(--ds-danger)]" />
          <span className={cn(dsText.ui, "min-w-0 flex-1 truncate font-semibold text-[color:var(--ds-fg)]")}>{s.workflow}</span>
          <span className={cn(dsText.caps, "shrink-0 text-[color:var(--ds-danger)]")}>Launch failed</span>
        </div>
        <p className={cn(dsText.meta, "text-[color:var(--ds-danger)] opacity-85")}>{s.subline}</p>
      </article>
    );
  }

  return (
    <article
      className={cn(
        "flex shrink-0 flex-col border",
        "w-[var(--ds-w-session-card)] gap-[var(--ds-space-snug)] p-[var(--ds-space-base)]",
        dsRadius.lg,
        dsSurface.card,
        s.phase === "failed" ? "border-[color:var(--ds-danger-border)]" : dsBorder.base,
      )}
    >
      <div className="flex items-center gap-[var(--ds-space-snug)]">
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} />
        <span className={cn(dsText.ui, "min-w-0 truncate font-semibold text-[color:var(--ds-fg)]")}>{s.workflow}</span>
        {s.queued ? (
          <span
            className={cn(
              "inline-flex shrink-0 items-center border px-[var(--ds-space-tight)]",
              "h-[var(--ds-h-xs)] gap-[var(--ds-space-hair)]",
              dsRadius.sm,
              dsText.micro,
              "border-[color:var(--ds-status-queued-border)] text-[color:var(--ds-status-queued-fg)]",
            )}
          >
            <span className={dsText.nums}>{s.queued}</span> queued
          </span>
        ) : null}
        <span className={cn(dsText.caps, "ml-auto shrink-0", tone.text)}>{tone.label}</span>
      </div>
      <span className={cn(dsText.meta, "-mt-[var(--ds-space-tight)] truncate text-[color:var(--ds-fg-muted)]", inFlight && dsText.nums)}>
        {s.subline}
      </span>

      {s.waiting && (
        <div
          className={cn(
            "flex items-start border",
            "gap-[var(--ds-space-snug)] px-[var(--ds-space-base)] py-[var(--ds-space-tight)]",
            dsRadius.md,
            "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)]",
          )}
        >
          <Hourglass aria-hidden className={cn(dsIcon.sm, "mt-px shrink-0 text-[color:var(--ds-status-waiting-fg)]")} />
          <span className={cn(dsText.meta, "min-w-0 text-[color:var(--ds-status-waiting-fg)]")}>
            Waiting <span className={dsText.nums}>{fmtElapsed(s.waiting.sinceSec + tick)}</span> for the{" "}
            <span className="font-semibold">{s.waiting.system}</span> lease — held by {s.waiting.heldByWorkflow}{" "}
            <span className={dsText.nums}>{s.waiting.heldByTrace}</span>
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-[var(--ds-space-tight)]">
        {s.browsers.map((b, i) => (
          <BrowserTile key={b.id} b={b} span={s.browsers.length % 2 === 1 && i === s.browsers.length - 1} />
        ))}
      </div>

      <div className="mt-auto flex flex-col gap-[var(--ds-space-snug)]">
        <div className={cn("flex shrink-0 items-center", dsSize.hMicroPipeline)}>
          {s.steps && s.steps.length >= 2 && (
            <span aria-hidden className="flex flex-1 items-center" title={s.steps.map((st) => st.label).join(" · ")}>
              {s.steps.map((st, i) => (
                <span key={st.label} className="flex flex-1 items-center last:flex-none">
                  <span
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      st.state === "done" && "bg-[var(--ds-success-fg)] opacity-85",
                      st.state === "current" && "bg-[var(--ds-accent)] ring-2 ring-[color:var(--ds-accent-quiet)]",
                      st.state === "pending" && cn("border bg-[var(--ds-surface-2)]", dsBorder.base),
                    )}
                  />
                  {i < s.steps!.length - 1 && (
                    <span
                      className={cn(
                        "h-px min-w-[3px] flex-1",
                        st.state === "done" ? "bg-[var(--ds-success-fg)] opacity-30" : "bg-[var(--ds-border)]",
                      )}
                    />
                  )}
                </span>
              ))}
            </span>
          )}
        </div>
        <div
          className={cn(
            dsText.meta,
            "flex items-center border-t text-[color:var(--ds-fg-muted)]",
            dsBorder.subtle,
            "gap-[var(--ds-space-snug)] pt-[var(--ds-space-snug)]",
          )}
        >
          <span className="min-w-0 flex-1 truncate" title={s.step ?? undefined}>
            {s.step ?? ""}
          </span>
          <span className={cn(dsText.nums, "shrink-0 tabular-nums")}>
            {s.elapsedSec > 0 ? fmtElapsed(s.elapsedSec + tick) : "—"}
          </span>
          <Button size="sm" variant="outline" onClick={NOOP} className="shrink-0">
            Stop
          </Button>
        </div>
      </div>
    </article>
  );
}

function AddWorkersDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [workflowId, setWorkflowId] = useState<DemoWorkflowId | undefined>(WORKER_SPAWN_WORKFLOWS[0]?.id);
  const [count, setCount] = useScopedState(open, 1);
  const [result, setResult] = useScopedState<WorkerSpawnResult | null>(open, null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" title="Add workers" description="Start parallel executors for one workflow">
        <DialogBody>
          <div className="flex flex-col gap-[var(--ds-space-loose)]">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-[var(--ds-space-base)]">
              <Field label="Workflow">
                <Select value={workflowId} onChange={e => { setWorkflowId(WORKER_SPAWN_WORKFLOWS.find(w => w.id === e.target.value)?.id); setResult(null); }}>
                  {WORKER_SPAWN_WORKFLOWS.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <div role="group" aria-label="How many workers to start" className="flex min-w-0 flex-col gap-[var(--ds-space-tight)]">
                <span className={cn(dsText.meta, "font-medium text-[color:var(--ds-fg-secondary)]")}>Workers</span>
                <span className="flex items-center gap-[var(--ds-space-tight)]">
                  <IconButton
                    size="md"
                    label="One fewer worker"
                    disabled={count <= 1}
                    onClick={() => setCount((n) => Math.max(1, n - 1))}
                    icon={<Minus aria-hidden className={dsIcon.md} />}
                  />
                  <span
                    aria-live="polite"
                    className={cn(dsText.section, dsText.nums, "w-8 text-center font-semibold text-[color:var(--ds-fg)]")}
                  >
                    {count}
                  </span>
                  <IconButton
                    size="md"
                    label="One more worker"
                    disabled={count >= MAX_WORKER_SPAWN}
                    onClick={() => setCount((n) => Math.min(MAX_WORKER_SPAWN, n + 1))}
                    icon={<Plus aria-hidden className={dsIcon.md} />}
                  />
                </span>
              </div>
            </div>

            {result && (
              <div className="flex flex-col gap-[var(--ds-space-snug)]" aria-live="polite" data-demo-spawn-result="">
                <span className={cn(dsText.ui, "font-semibold text-[color:var(--ds-fg)]")}>{result.headline}</span>
                <div className={cn("flex flex-col overflow-hidden border", dsRadius.md, dsBorder.base)}>
                  {result.outcomes.map((o) => (
                    <span
                      key={o.index}
                      className={cn(
                        "flex min-w-0 items-center border-b last:border-b-0",
                        dsBorder.subtle,
                        "h-[var(--ds-h-row)] gap-[var(--ds-space-base)] px-[var(--ds-space-base)]",
                        dsText.meta,
                      )}
                    >
                      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--ds-success-fg)]" />
                      <span className={cn(dsText.nums, "w-12 shrink-0 text-[color:var(--ds-fg-muted)]")}>#{o.index}</span>
                      <span className={cn(dsText.caps, "w-16 shrink-0 text-[color:var(--ds-success-fg)]")}>started</span>
                      <span className="min-w-0 flex-1 truncate text-[color:var(--ds-fg-muted)]">
                        opens {o.claimed.join(" · ")}
                      </span>
                      <span className={cn(dsText.nums, "shrink-0 text-[color:var(--ds-fg-secondary)]")}>{o.instance}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </DialogBody>
        <DialogFooter meta={result ? `${result.started} started` : undefined}>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button variant="primary" disabled={!workflowId} onClick={() => workflowId && setResult(planWorkerSpawn(workflowId, count))}>
            Start {count} {count === 1 ? "worker" : "workers"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DemoSessionPanel({ tick }: { tick: number }) {
  const [addOpen, setAddOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const running = DEMO_SESSIONS.filter((s) => s.phase === "running").length;
  const auth = DEMO_SESSIONS.filter((s) => s.phase === "authenticating").length;
  const idle = DEMO_SESSIONS.filter((s) => s.phase === "idle" || s.phase === "keepalive").length;
  const failed = DEMO_SESSIONS.filter((s) => s.phase === "failed").length;
  const sickBrowsers = DEMO_SESSIONS.flatMap((s) => s.browsers).filter((b) => b.health !== "healthy").length;
  const blocked = DEMO_SESSIONS.filter((s) => s.waiting);

  return (
    <section aria-label="Session Panel" className={cn("shrink-0 border-t", dsBorder.base, dsSurface.card)}>
      <div className={cn("flex items-center", dsSize.hBar, "gap-[var(--ds-space-base)] px-[var(--ds-shell-inset)]")}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-center overflow-hidden text-left",
            "h-[var(--ds-h-md)] gap-[var(--ds-space-cozy)] px-[var(--ds-space-tight)]",
            dsRadius.md,
            dsFocus,
            dsMotion.fast,
            "hover:bg-[var(--ds-surface-3)]",
          )}
        >
          {open ? (
            <ChevronDown aria-hidden className={cn(dsIcon.md, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
          ) : (
            <ChevronUp aria-hidden className={cn(dsIcon.md, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
          )}
          <span className={cn(dsText.ui, "shrink-0 font-semibold text-[color:var(--ds-fg)]")}>Sessions</span>
          <span className={cn(dsText.meta, "flex shrink-0 items-center gap-[var(--ds-space-cozy)] text-[color:var(--ds-fg-muted)]")}>
            <span className="inline-flex items-center gap-[var(--ds-space-tight)]">
              <span aria-hidden className="size-1.5 rounded-full bg-[var(--ds-success-fg)]" />
              {running} running
            </span>
            <span className="inline-flex items-center gap-[var(--ds-space-tight)]">
              <span
                aria-hidden
                className="size-1.5 rounded-full bg-[var(--ds-status-waiting-fg)] animate-pulse motion-reduce:animate-none"
              />
              {auth} authenticating
            </span>
            <span className="inline-flex items-center gap-[var(--ds-space-tight)]">
              <span aria-hidden className="size-1.5 rounded-full bg-[var(--ds-fg-faint)]" />
              {idle} idle
            </span>
            {failed > 0 && (
              <span className="inline-flex items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-danger)]">
                <span aria-hidden className="size-1.5 rounded-full bg-[var(--ds-danger)]" />
                {failed} failed
              </span>
            )}
          </span>
          {blocked.length > 0 && (
            <span
              title={blocked.map((s) => `${s.workflow} is waiting on the ${s.waiting?.system} lease`).join(" · ")}
              className={capacityChip(true)}
            >
              <Hourglass aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
              {blocked.length} waiting on a lease
            </span>
          )}
          {sickBrowsers > 0 && (
            <span className={capacityChip(true)}>
              <AlertTriangle aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
              {sickBrowsers} browsers need attention
            </span>
          )}
        </button>
        <span className="flex shrink-0 items-center gap-[var(--ds-space-snug)]">
          <IconButton
            size="sm"
            label="Add workers"
            title="Start parallel executors — pick a workflow and how many"
            aria-haspopup="dialog"
            onClick={() => setAddOpen(true)}
            icon={<Plus aria-hidden className={dsIcon.md} />}
          />
          <span
            title={`App ${DEMO_APP_VERSION} — MAJOR moves when a dashboard change reaches some or all workflows (prior-version runs archive); MINOR when it reaches none. A run that RAN under a different version carries its own, which is a fact about the run and stays on the run.`}
            className={cn(dsText.meta, dsText.nums, "shrink-0 text-[color:var(--ds-fg-muted)]")}
          >
            {appVersionTag(DEMO_APP_VERSION_PARTS)}
          </span>
          <span aria-hidden className="h-[var(--ds-h-xs)] w-px shrink-0 bg-[var(--ds-border)]" />
          <span className={cn(dsText.meta, "inline-flex items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-success-fg)]")}>
            <span aria-hidden className="size-1.5 rounded-full bg-[var(--ds-success-fg)] animate-pulse motion-reduce:animate-none" />
            Live
          </span>
        </span>
      </div>

      {open && (
        <div
          className={cn(
            "flex items-stretch overflow-x-auto border-t",
            dsBorder.subtle,
            "gap-[var(--ds-space-base)] px-[var(--ds-shell-inset)] py-[var(--ds-space-cozy)]",
          )}
        >
          {DEMO_SESSIONS.map((s) => (
            <SessionCard key={s.id} s={s} tick={tick} />
          ))}
        </div>
      )}

      <AddWorkersDialog open={addOpen} onOpenChange={setAddOpen} />
    </section>
  );
}

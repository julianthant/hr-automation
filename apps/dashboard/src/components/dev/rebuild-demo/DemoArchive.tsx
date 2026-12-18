import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  ArrowUpRight,
  Archive,
  BadgeCheck,
  Camera,
  Download,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  ImageOff,
  Info,
  Lock,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Badge,
  Banner,
  BulletList,
  Button,
  Card,
  CardBody,
  Chip,
  ChipRow,
  CountBadge,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  EmptyState,
  Field,
  IconButton,
  MetaLine,
  PageHeader,
  Panel,
  PanelBody,
  PanelFooter,
  PanelHeader,
  PanelToolbar,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchInput,
  SectionLabel,
  Select,
  StatusPill,
  Tab,
  TabList,
  TabPanel,
  Table,
  Tabs,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Well,
  dsFocus,
  dsIcon,
  dsMotion,
  dsRadius,
  dsText,
  useToasts,
} from "./demo-ui";
import {
  ARCHIVE_SORT_LABEL,
  BUMP_KIND_LABEL,
  BUMP_SCOPE_LABEL,
  DEMO_ARCHIVE,
  DEMO_CHANGE_RECORDS,
  EMPTY_ARCHIVE_QUERY,
  allTopLevelRows,
  archiveQueryIsFiltered,
  archivedCapture,
  archivedRunExportName,
  archivedRunTouchedTest,
  archivedVersionTag,
  changeRecordFor,
  bumpNameLabel,
  bumpTargetLabel,
  deriveRelaunchPlan,
  deriveVersionRegistry,
  exportArchivedRunJson,
  flattenArchiveTable,
  groupArchiveByBump,
  queryArchive,
  relaunchFromArchive,
  type ArchiveQuery,
  type ArchiveSortDir,
  type ArchiveSortKey,
  type ArchiveTableItem,
  type ArchivedEvidenceWire,
  type ArchivedRunWire,
  type RelaunchResult,
} from "./demo-archive-wire";
import { captureAspect, CaptureLightbox, downloadDemoFile } from "./DemoEvidence";
import { DEMO_WORKFLOWS, fmtClock, plural, workflowVersionTag } from "./demo-wire";
import { PROPOSED_STATUS, type ProposedStatus } from "./demo-status";
import { DemoVersionBumpDialog, type BumpTarget } from "./DemoVersionBump";

type ArchiveTab = "summary" | "logs" | "data" | "people" | "evidence";
type ArchiveView = "runs" | "versions";

export function DemoArchivePage({
  onBack,
  onOpenWorkflow,
}: {
  onBack: () => void;
  onOpenWorkflow: (workflowLabel: string) => void;
}) {
  const [view, setView] = useState<ArchiveView>("runs");
  const [query, setQuery] = useState<ArchiveQuery>(EMPTY_ARCHIVE_QUERY);
  const [selectedId, setSelectedId] = useState(DEMO_ARCHIVE[0]?.runId ?? "");
  const [relaunch, setRelaunch] = useState<{ runId: string; result: RelaunchResult } | null>(null);
  const [confirming, setConfirming] = useState<ArchivedRunWire | null>(null);
  const [bump, setBump] = useState<BumpTarget | null>(null);

  const workflows = useMemo(() => {
    const seen = new Map<string, string>();
    for (const run of DEMO_ARCHIVE) seen.set(run.workflowId, run.workflowLabel);
    return [...seen.entries()];
  }, []);

  const statuses = useMemo(() => {
    const seen = new Set<ProposedStatus>();
    for (const run of DEMO_ARCHIVE) seen.add(run.finalStatus);
    return [...seen];
  }, []);

  const visible = useMemo(() => queryArchive(DEMO_ARCHIVE, query), [query]);

  const selected = visible.find((run) => run.runId === selectedId) ?? visible[0] ?? null;

  if (selected && selected.runId !== selectedId) setSelectedId(selected.runId);

  const sections = useMemo(() => groupArchiveByBump(visible), [visible]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const items = useMemo(() => flattenArchiveTable(sections, collapsed), [sections, collapsed]);

  const setQueryPart = useCallback(<K extends keyof ArchiveQuery>(key: K, value: ArchiveQuery[K]) => {
    setQuery((prev) => ({ ...prev, [key]: value }));
  }, []);

  const toggleSort = useCallback((key: ArchiveSortKey) => {
    setQuery((prev) => {
      if (prev.sort === key) return { ...prev, dir: prev.dir === "asc" ? "desc" : "asc" };
      const opensDescending: ArchiveSortKey[] = ["when", "duration"];
      const dir: ArchiveSortDir = opensDescending.includes(key) ? "desc" : "asc";
      return { ...prev, sort: key, dir };
    });
  }, []);

  const toggleSection = useCallback((bumpId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(bumpId)) next.delete(bumpId);
      else next.add(bumpId);
      return next;
    });
  }, []);

  const filtered = archiveQueryIsFiltered(query);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Archive"
        icon={<Archive aria-hidden className={dsIcon.lg} />}
        badge={
          <Badge tone="neutral">
            <Lock aria-hidden className={dsIcon.sm} />
            read-only
          </Badge>
        }
        back={
          <Button variant="ghost" size="sm" icon={<ArrowLeft aria-hidden className={dsIcon.md} />} onClick={onBack}>
            Back to the dashboard
          </Button>
        }
        actions={
          <span
            role="group"
            aria-label="Archive view"
            className="inline-flex items-center gap-[var(--ds-space-hair)] rounded-[var(--ds-radius-md)] border border-[color:var(--ds-recess-border)] bg-[var(--ds-recess-bg)] p-[var(--ds-space-hair)]"
          >
            <Button size="sm" variant={view === "runs" ? "secondary" : "ghost"} aria-pressed={view === "runs"} onClick={() => setView("runs")}>
              Archived runs
            </Button>
            <Button
              size="sm"
              variant={view === "versions" ? "secondary" : "ghost"}
              aria-pressed={view === "versions"}
              onClick={() => setView("versions")}
            >
              Versions & bumps
            </Button>
          </span>
        }
      />

      {view === "versions" ? (
        <VersionsView onBump={setBump} />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-[var(--ds-space-base)] p-[var(--ds-space-cozy)] min-[1180px]:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
          <Panel className="min-h-0">
            <PanelHeader
              title="Archived runs"
              meta={`${visible.length.toLocaleString()} of ${DEMO_ARCHIVE.length.toLocaleString()}`}
              actions={
                <Popover>
                  <PopoverTrigger asChild>
                    <IconButton
                      size="sm"
                      label="Retention"
                      icon={<Info aria-hidden className={dsIcon.md} />}
                      className="text-[color:var(--ds-fg-faint)] hover:text-[color:var(--ds-fg)] data-[state=open]:text-[color:var(--ds-fg)]"
                    />
                  </PopoverTrigger>
                  <PopoverContent title="Retention" width="lg" align="end">
                    <BulletList
                      items={[
                        "An archived row is kept indefinitely — it is the audit copy.",
                        "Its evidence images are kept 90 days from the run's end and then purged; a purged pointer still names what it was of.",
                        "The write ledger is never archived and never pruned, which is why a run here still lists what it filed.",
                      ]}
                    />
                  </PopoverContent>
                </Popover>
              }
            />

            <PanelToolbar label="Find an archived run" className="gap-[var(--ds-space-snug)] overflow-x-auto">
              <SearchInput
                aria-label="Search archived runs by name, EID, trace id or confirmation number"
                placeholder="Name, EID, trace, confirmation…"
                value={query.text}
                onChange={(event) => setQueryPart("text", event.target.value)}
                onClear={() => setQueryPart("text", "")}
                className="min-w-[200px] flex-1"
              />
              <Select
                aria-label="Workflow"
                value={query.workflowId}
                onChange={(event) => setQueryPart("workflowId", event.target.value)}
                className="w-auto shrink-0"
              >
                <option value="all">Every workflow</option>
                {workflows.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Final status"
                value={query.status}
                onChange={(event) => setQueryPart("status", event.target.value as ProposedStatus | "all")}
                className="w-auto shrink-0"
              >
                <option value="all">Any outcome</option>
                {statuses.map((status) => (
                  <option key={status} value={status}>
                    {PROPOSED_STATUS[status].label}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Instance"
                value={query.instance}
                onChange={(event) => setQueryPart("instance", event.target.value as ArchiveQuery["instance"])}
                className="w-auto shrink-0"
              >
                <option value="all">Any instance</option>
                <option value="prod">Production only</option>
                <option value="test">Touched a test instance</option>
              </Select>
              {filtered && (
                <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setQuery(EMPTY_ARCHIVE_QUERY)}>
                  Clear
                </Button>
              )}
            </PanelToolbar>

            <ArchiveTable
              items={items}
              sections={sections}
              sort={query.sort}
              dir={query.dir}
              onSort={toggleSort}
              collapsed={collapsed}
              onToggleSection={toggleSection}
              selectedId={selected?.runId}
              onSelect={setSelectedId}
              filtered={filtered}
              onClearFilters={() => setQuery(EMPTY_ARCHIVE_QUERY)}
            />
          </Panel>

          {selected ? (
            <ArchivedRunDetail key={selected.runId}
              run={selected}
              relaunch={relaunch?.runId === selected.runId ? relaunch.result : null}
              onRelaunch={() => setConfirming(selected)}
              onDismiss={() => setRelaunch(null)}
              onOpenWorkflow={onOpenWorkflow}
            />
          ) : (
            <Panel>
              <PanelBody>
                <EmptyState
                  title="Nothing selected"
                  description="Pick an archived run on the left to see its stored snapshot."
                />
              </PanelBody>
            </Panel>
          )}
        </div>
      )}

      <RelaunchConfirmDialog
        run={confirming}
        onCancel={() => setConfirming(null)}
        onConfirm={(run) => {
          setConfirming(null);
          setRelaunch({ runId: run.runId, result: relaunchFromArchive(run) });
        }}
      />

      <DemoVersionBumpDialog target={bump} onClose={() => setBump(null)} onOpenArchive={() => setView("runs")} />
    </div>
  );
}

const ARCHIVE_ROW_PX = 32;
const ARCHIVE_SECTION_PX = 52;

function ArchiveTable({
  items,
  sections,
  sort,
  dir,
  onSort,
  collapsed,
  onToggleSection,
  selectedId,
  onSelect,
  filtered,
  onClearFilters,
}: {
  items: ArchiveTableItem[];
  sections: { bumpId: string; runs: ArchivedRunWire[] }[];
  sort: ArchiveSortKey;
  dir: ArchiveSortDir;
  onSort: (key: ArchiveSortKey) => void;
  collapsed: ReadonlySet<string>;
  onToggleSection: (bumpId: string) => void;
  selectedId?: string;
  onSelect: (runId: string) => void;
  filtered: boolean;
  onClearFilters: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (items[index]?.kind === "section" ? ARCHIVE_SECTION_PX : ARCHIVE_ROW_PX),
    overscan: 12,
  });
  const windowed = virtualizer.getVirtualItems();
  const before = windowed[0]?.start ?? 0;
  const last = windowed.at(-1);
  const after = last ? virtualizer.getTotalSize() - last.end : 0;
  const head = (key: ArchiveSortKey) => ({
    sort: sort === key ? (dir === "asc" ? ("ascending" as const) : ("descending" as const)) : ("none" as const),
    onSort: () => onSort(key),
    children: ARCHIVE_SORT_LABEL[key],
  });

  if (items.length === 0) {
    return (
      <PanelBody>
        <EmptyState
          icon={<Archive aria-hidden className={dsIcon.lg} />}
          title={filtered ? "Nothing in the archive matches" : "The archive is empty"}
          description={
            filtered
              ? "Every archived run was excluded by the search or one of the filters. Clearing them shows all of them again."
              : "A run reaches the archive only when its workflow's MAJOR version bumps. Nothing has bumped yet."
          }
          action={
            filtered ? (
              <Button size="sm" variant="secondary" onClick={onClearFilters}>
                Clear the search and filters
              </Button>
            ) : undefined
          }
        />
      </PanelBody>
    );
  }

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
      <Table label="Archived runs" layout="fixed" className="min-w-[720px]">
        <colgroup>
          <col className="w-[var(--ds-w-archive-status)]" />
          <col />
          <col className="w-[var(--ds-w-archive-trace)]" />
          <col className="w-[var(--ds-w-archive-when)]" />
          <col className="w-[var(--ds-w-archive-duration)]" />
        </colgroup>
        <THead>
          <TR>
            <TH {...head("status")} />
            <TH {...head("name")} />
            <TH {...head("trace")} />
            <TH {...head("when")} />
            <TH align="right" className="whitespace-nowrap" {...head("duration")} />
          </TR>
        </THead>
        <TBody>
          {before > 0 && (
            <tr aria-hidden style={{ height: before }}>
              <td colSpan={5} />
            </tr>
          )}
          {windowed.map((virtual) => {
            const item = items[virtual.index];
            if (!item) return null;
            if (item.kind === "section") {
              const section = sections.find((s) => s.bumpId === item.bumpId);
              return (
                <BumpSectionRow
                  key={`section-${item.bumpId}`}
                  bumpId={item.bumpId}
                  count={item.count}
                  collapsed={collapsed.has(item.bumpId)}
                  onToggle={() => onToggleSection(item.bumpId)}
                  hidden={section === undefined}
                />
              );
            }
            return (
              <ArchiveRow
                key={item.run.runId}
                run={item.run}
                selected={item.run.runId === selectedId}
                onSelect={() => onSelect(item.run.runId)}
              />
            );
          })}
          {after > 0 && (
            <tr aria-hidden style={{ height: after }}>
              <td colSpan={5} />
            </tr>
          )}
        </TBody>
      </Table>
    </div>
  );
}

function ArchiveStatusLead({ children }: { children?: ReactNode }) {
  return (
    <span
      aria-hidden={children ? undefined : true}
      className={cn(dsIcon.sm, "inline-flex shrink-0 items-center justify-center")}
    >
      {children}
    </span>
  );
}

function ArchiveRow({ run, selected, onSelect }: { run: ArchivedRunWire; selected: boolean; onSelect: () => void }) {
  const warnCount =
    run.finalStatus === "doneWarnings" ? (run.warnings?.count ?? 1) : undefined;
  return (
    <TR interactive selected={selected} onClick={onSelect} className="cursor-pointer">
      <TD className="truncate">
        <span className="inline-flex min-w-0 items-center gap-[var(--ds-space-snug)]">
          <ArchiveStatusLead />
          <StatusPill status={run.finalStatus} size="sm" hideIcon />
          {warnCount != null && warnCount > 0 && (
            <span
              title={run.warnings?.first ?? "Finished with warnings"}
              className={cn(
                "inline-flex h-[var(--ds-h-xs)] shrink-0 items-center gap-[var(--ds-space-tight)] rounded-[var(--ds-radius-sm)] border px-[var(--ds-space-snug)]",
                "border-[color:var(--ds-status-done-warnings-border)] bg-[var(--ds-status-done-warnings-bg)] text-[color:var(--ds-status-done-warnings-fg)]",
                dsText.meta,
                dsText.nums,
                dsText.flush,
              )}
            >
              <TriangleAlert aria-hidden className={dsIcon.sm} />
              {warnCount}
            </span>
          )}
        </span>
      </TD>
      <TD className="min-w-0">
        <span className="flex min-w-0 items-center gap-[var(--ds-space-snug)]">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onSelect();
            }}
            className={cn("min-w-0 flex-1 truncate text-left text-[color:var(--ds-fg)]", dsFocus)}
            title={`${run.displayName ?? run.title} · ${run.workflowCode} ${archivedVersionTag(run)}`}
          >
            {run.displayName ?? run.title}
            <span className={cn(dsText.meta, dsText.nums, "text-[color:var(--ds-fg-muted)]")}>
              {" "}
              · {run.workflowCode} {archivedVersionTag(run)}
            </span>
          </button>
          {run.dryRun && (
            <span
              title="Dry run — this rehearsal reads the systems and writes nothing."
              className={cn(
                "inline-flex h-[var(--ds-h-xs)] shrink-0 items-center gap-[var(--ds-space-tight)] rounded-[var(--ds-radius-sm)] border px-[var(--ds-space-snug)]",
                "border-[color:var(--ds-info-border)] bg-[var(--ds-info-bg)] text-[color:var(--ds-info-fg)]",
                dsText.meta,
                dsText.flush,
              )}
            >
              <FlaskConical aria-hidden className={dsIcon.sm} />
              dry run
            </span>
          )}
          {archivedRunTouchedTest(run) && (
            <TriangleAlert
              aria-label="touched a test instance"
              className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-status-waiting-fg)]")}
            />
          )}
        </span>
      </TD>
      <TD numeric className="truncate text-[color:var(--ds-fg-muted)]">
        {run.traceId}
      </TD>
      <TD numeric className="whitespace-nowrap text-[color:var(--ds-fg-muted)]">
        {run.endedAt}
      </TD>
      <TD align="right" numeric className="whitespace-nowrap text-[color:var(--ds-fg-faint)]">
        {run.durationLabel}
      </TD>
    </TR>
  );
}

function BumpSectionRow({
  bumpId,
  count,
  collapsed,
  onToggle,
  hidden,
}: {
  bumpId: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  hidden: boolean;
}) {
  const record = changeRecordFor(bumpId);
  if (hidden) return null;
  const target = record ? bumpTargetLabel(record) : undefined;
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  const cell = "bg-[var(--ds-surface-2)] border-b border-[color:var(--ds-border)]";
  const summary = record
    ? `${record.fromVersion} to ${record.toVersion}, ${record.kind} bump${target ? ` — ${target.text}` : ""}, ${plural(count, "run")}`
    : `${bumpId} — change record missing, ${plural(count, "run")}`;

  return (
    <TR interactive onClick={onToggle} className={cn("h-auto", dsMotion.fast)}>
      <TD className={cn(cell, "align-middle")}>
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          className={cn(
            "flex min-w-0 cursor-pointer items-center gap-[var(--ds-space-snug)] text-left",
            dsFocus,
            dsRadius.sm,
          )}
        >
          <ArchiveStatusLead>
            <Chevron aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
          </ArchiveStatusLead>
          <span className="sr-only">{summary}</span>
          {record ? (
            <Badge tone={record.kind === "major" ? "warning" : "neutral"} title={BUMP_KIND_LABEL[record.kind]}>
              {record.kind}
            </Badge>
          ) : (
            <span aria-hidden className={cn(dsText.meta, "text-[color:var(--ds-danger)]")}>
              no record
            </span>
          )}
        </button>
      </TD>

      <TD className={cn(cell, "min-w-0")}>
        {record ? (
          <span
            className={cn(dsText.meta, dsText.nums, "block min-w-0 truncate font-semibold text-[color:var(--ds-fg)]")}
            title={target ? `${BUMP_SCOPE_LABEL[record.scope]} — ${target.full}` : undefined}
          >
            {bumpNameLabel(record)}
          </span>
        ) : (
          <span className={cn(dsText.meta, "block min-w-0 truncate text-[color:var(--ds-danger)]")}>
            Change record missing
          </span>
        )}
      </TD>

      <TD numeric className={cn(cell, "truncate text-[color:var(--ds-fg-muted)]")}>
        {bumpId}
      </TD>

      <TD numeric className={cn(cell, "whitespace-nowrap text-[color:var(--ds-fg-muted)]")}>
        {record?.at}
      </TD>

      <TD align="right" className={cn(cell, "whitespace-nowrap")}>
        <span className="inline-flex items-center gap-[var(--ds-space-tight)]">
          <CountBadge value={count} />
          <Popover>
            <PopoverTrigger asChild>
              <IconButton
                size="xs"
                onClick={(event) => event.stopPropagation()}
                label={record ? `About this bump — ${bumpNameLabel(record)}` : `About ${bumpId}`}
                icon={<Info aria-hidden className={dsIcon.sm} />}
                className="shrink-0 data-[state=open]:bg-[var(--ds-surface-3)] data-[state=open]:text-[color:var(--ds-fg)]"
              />
            </PopoverTrigger>
            <PopoverContent
              title={record ? bumpNameLabel(record) : "Change record missing"}
              description={record ? BUMP_KIND_LABEL[record.kind] : undefined}
              width="lg"
              align="end"
            >
              {record && target ? (
                <div className="flex flex-col gap-[var(--ds-space-base)]">
                  <p className={cn(dsText.body, "text-[color:var(--ds-fg)]")}>{record.what}</p>
                  <p className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>{record.why}</p>
                  <p className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>{target.full}</p>
                  <MetaLine items={[record.by, record.commit, record.at, `${plural(record.archivedRuns, "run")} archived`]} />
                </div>
              ) : (
                <p className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>
                  Swept by <span className={dsText.nums}>{bumpId}</span>, which the change-record store does not hold. The runs
                  are intact; what is missing is why they were archived.
                </p>
              )}
            </PopoverContent>
          </Popover>
        </span>
      </TD>
    </TR>
  );
}

function ArchivedRunDetail({
  run,
  relaunch,
  onRelaunch,
  onDismiss,
  onOpenWorkflow,
}: {
  run: ArchivedRunWire;
  relaunch: RelaunchResult | null;
  onRelaunch: () => void;
  onDismiss: () => void;
  onOpenWorkflow: (workflowLabel: string) => void;
}) {
  const [tab, setTab] = useState<ArchiveTab>("summary");
  const [openCapture, setOpenCapture] = useState<number | null>(null);
  const { toast } = useToasts();

  const workflow = DEMO_WORKFLOWS[run.workflowId];
  const olderMajor = run.workflowVersion < workflow.version;
  const retained = run.evidence.filter((item) => item.retention === "retained");

  const exportRun = () => {
    downloadDemoFile(archivedRunExportName(run), exportArchivedRunJson(run), "application/json");
    toast({ tone: "success", title: "Archived run exported", description: archivedRunExportName(run) });
  };

  return (
    <Panel className="min-h-0">
      <PanelHeader
        title={run.displayName ?? run.title}
        subtitle={`${run.subtitle} · archived ${run.archivedAt} by ${run.provenance.archivedBy}`}
        meta={<StatusPill status={run.finalStatus} size="sm" />}
        actions={
          <Button size="sm" variant="ghost" icon={<Download aria-hidden className={dsIcon.md} />} onClick={exportRun}>
            Export
          </Button>
        }
      />

      {relaunch && <div className="px-[var(--ds-space-cozy)] pt-[var(--ds-space-cozy)]">
        
          <Banner
            tone="success"
            title={relaunch.headline}
            action={
              <span className="flex items-center gap-[var(--ds-space-tight)]">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<ArrowUpRight aria-hidden className={dsIcon.md} />}
                  onClick={() => onOpenWorkflow(relaunch.created.panel)}
                >
                  Open {relaunch.created.panel}
                </Button>
                <Button size="sm" variant="ghost" onClick={onDismiss}>
                  Dismiss
                </Button>
              </span>
            }
          >
            <span className="flex flex-col gap-[var(--ds-space-tight)]">
              <span>{relaunch.detail}</span>
              <MetaLine items={[`new run ${relaunch.created.traceId}`, `lands in ${relaunch.created.panel}`]} />
            </span>
          </Banner>
      </div>}

      <Tabs value={tab} onValueChange={(next) => setTab(next as ArchiveTab)} className="min-h-0 flex-1">
        <TabList label="Archived run detail">
          <Tab value="summary">Summary</Tab>
          <Tab value="logs" count={run.logs.length}>
            Logs
          </Tab>
          <Tab value="data" count={run.data.length}>
            Data
          </Tab>
          {run.members.length > 0 && (
            <Tab value="people" count={run.members.length}>
              People
            </Tab>
          )}
          <Tab value="evidence" count={run.evidence.length}>
            Evidence
          </Tab>
        </TabList>

        <TabPanel value="summary" className="flex flex-col gap-[var(--ds-space-cozy)] p-[var(--ds-space-cozy)]">
          <ChipRow>
            <Chip label="version">{archivedVersionTag(run)}</Chip>
            <Chip label="app">{run.appVersion}</Chip>
            <Chip label="trace">{run.traceId}</Chip>
            <Chip label="by">{run.requestedBy}</Chip>
            <Chip label="priority" tone={run.priority === "bulk" ? "neutral" : "info"}>
              {run.priority}
            </Chip>
            {run.preset && <Chip label="preset">{run.preset}</Chip>}
            {run.dryRun && (
              <Chip tone="info" icon={<FlaskConical aria-hidden className={dsIcon.sm} />}>
                dry run — wrote nothing
              </Chip>
            )}
            {archivedRunTouchedTest(run) && (
              <Chip tone="warning" icon={<TriangleAlert aria-hidden className={dsIcon.sm} />}>
                test instance
              </Chip>
            )}
            {olderMajor && <Chip tone="warning">shape moved · {workflowVersionTag(workflow)}</Chip>}
          </ChipRow>

          <MetaLine
            items={[
              run.workflowLabel,
              `code ${run.workflowCode}`,
              `enqueued ${run.enqueuedAt}`,
              `ended ${run.endedAt}`,
              `ran ${run.durationLabel}`,
              ...Object.entries(run.resolvedInstance).map(([system, instance]) => `${system} ${instance}`),
            ]}
          />

          <BumpRecordCard bumpId={run.bumpId} />

          {run.failure && (
            <Card tone="danger">
              <CardBody className="flex flex-col gap-[var(--ds-space-snug)]">
                <SectionLabel>Failure record</SectionLabel>
                <p className={cn(dsText.ui, "text-[color:var(--ds-fg)]")}>{run.failure.headline}</p>
                <Well>
                  <SectionLabel className="mb-[var(--ds-space-tight)]">What this run left behind</SectionLabel>
                  <p className={cn(dsText.body, "text-[color:var(--ds-fg-secondary)]")}>{run.failure.writeState}</p>
                </Well>
                <MetaLine items={[run.failure.classification]} />
                <p className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>{run.failure.cause}</p>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardBody className="flex flex-col gap-[var(--ds-space-snug)]">
              <div className="flex items-center gap-[var(--ds-space-snug)]">
                <SectionLabel>Receipt — stored, not re-derived</SectionLabel>
                <Badge
                  tone={run.receipt.confidence === "verified" ? "success" : run.receipt.confidence === "partial" ? "warning" : "neutral"}
                  className="ml-auto"
                >
                  {run.receipt.confidence}
                </Badge>
              </div>
              <p className={cn(dsText.ui, "text-[color:var(--ds-fg)]")}>{run.receipt.headline}</p>
              <Table label="Archived receipt lines">
                <TBody>
                  {run.receipt.lines.map((line) => (
                    <TR key={line.label}>
                      <TD className="w-[180px] text-[color:var(--ds-fg-muted)]">{line.label}</TD>
                      <TD numeric>{line.value}</TD>
                      <TD align="right" className="w-[90px]">
                        {line.verified ? (
                          <span className={cn(dsText.micro, "text-[color:var(--ds-success-fg)]")}>read back</span>
                        ) : (
                          <span className={cn(dsText.micro, "text-[color:var(--ds-fg-faint)]")}>—</span>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="flex flex-col gap-[var(--ds-space-snug)]">
              <SectionLabel>Step timeline</SectionLabel>
              <ul className="flex flex-col">
                {run.steps.map((step) => (
                  <li
                    key={step.label}
                    className="flex min-w-0 items-center gap-[var(--ds-space-snug)] border-b border-[color:var(--ds-border-subtle)] py-[var(--ds-space-tight)] last:border-b-0"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        step.state === "done" && "bg-[var(--ds-status-verified-mark)]",
                        step.state === "failed" && "bg-[var(--ds-status-failed-mark)]",
                        step.state === "cancelled" && "bg-[var(--ds-status-cancelled-mark)]",
                        step.state === "skipped" && "bg-[var(--ds-fg-faint)]",
                      )}
                    />
                    <span className={cn(dsText.body, "min-w-0 flex-1 truncate text-[color:var(--ds-fg)]")}>{step.label}</span>
                    <span className={cn(dsText.meta, "shrink-0 text-[color:var(--ds-fg-muted)]")}>{step.state}</span>
                    <span className={cn(dsText.meta, dsText.nums, "w-[70px] shrink-0 text-right text-[color:var(--ds-fg-faint)]")}>
                      {step.durationLabel ?? "—"}
                    </span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>

          <div className="grid grid-cols-1 gap-[var(--ds-space-base)] min-[900px]:grid-cols-2">
            <Card>
              <CardBody grow className="flex flex-col gap-[var(--ds-space-snug)]">
                <SectionLabel>Immutable input — what a relaunch replays</SectionLabel>
                {run.input.map((item) => (
                  <div key={item.label} className="flex min-w-0 items-baseline gap-[var(--ds-space-snug)]">
                    <span className={cn(dsText.meta, "w-[110px] shrink-0 text-[color:var(--ds-fg-muted)]")}>{item.label}</span>
                    <span className={cn(dsText.body, dsText.nums, "min-w-0 truncate text-[color:var(--ds-fg)]")}>{item.value}</span>
                  </div>
                ))}
              </CardBody>
            </Card>

            <Card>
              <CardBody grow className="flex flex-col gap-[var(--ds-space-snug)]">
                <SectionLabel>Attempts</SectionLabel>
                {run.attempts.map((attempt) => (
                  <div key={attempt.ordinal} className="flex min-w-0 flex-col gap-[var(--ds-space-hair)]">
                    <span className="flex min-w-0 items-center gap-[var(--ds-space-snug)]">
                      <span className={cn(dsText.meta, dsText.nums, "shrink-0 text-[color:var(--ds-fg-muted)]")}>
                        #{attempt.ordinal}
                      </span>
                      <StatusPill status={attempt.outcome} size="sm" hideIcon />
                      <span className={cn(dsText.meta, dsText.nums, "min-w-0 truncate text-[color:var(--ds-fg)]")}>
                        {attempt.traceId}
                      </span>
                      <span className={cn(dsText.micro, "ml-auto shrink-0 text-[color:var(--ds-fg-faint)]")}>{attempt.at}</span>
                    </span>
                    <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>{attempt.note}</span>
                  </div>
                ))}
              </CardBody>
            </Card>
          </div>

          {run.decisions.length > 0 && (
            <Card>
              <CardBody className="flex flex-col gap-[var(--ds-space-base)]">
                <SectionLabel>Decisions</SectionLabel>
                {run.decisions.map((decision) => (
                  <div key={`${decision.at}-${decision.kind}`} className="flex min-w-0 flex-col gap-[var(--ds-space-hair)]">
                    <span className="flex min-w-0 items-center gap-[var(--ds-space-snug)]">
                      <Badge tone="neutral">{decision.kind}</Badge>
                      <span className={cn(dsText.micro, dsText.nums, "ml-auto shrink-0 text-[color:var(--ds-fg-faint)]")}>
                        {decision.at} · {decision.by}
                      </span>
                    </span>
                    <span className={cn(dsText.body, "text-[color:var(--ds-fg)]")}>{decision.question}</span>
                    <span className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>{decision.answer}</span>
                  </div>
                ))}
              </CardBody>
            </Card>
          )}

          <Card>
            <CardBody className="flex flex-col gap-[var(--ds-space-snug)]">
              <SectionLabel>Write ledger — never archived</SectionLabel>
              {run.ledger.length === 0 ? (
                <Well>
                  <span className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>
                    This run filed nothing, so it has no ledger entry. An absent entry is itself the answer to “did this
                    write?”.
                  </span>
                </Well>
              ) : (
                <Table label="Ledger entries filed by this run">
                  <THead>
                    <TR>
                      <TH>System</TH>
                      <TH>Action</TH>
                      <TH>Confirmation</TH>
                      <TH>Instance</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {run.ledger.map((entry) => (
                      <TR key={entry.confirmation}>
                        <TD>{entry.system}</TD>
                        <TD>{entry.action}</TD>
                        <TD numeric>{entry.confirmation}</TD>
                        <TD>
                          <Chip tone={entry.instance === "test" ? "warning" : "neutral"}>{entry.instance}</Chip>
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardBody className="flex flex-col gap-[var(--ds-space-snug)]">
              <SectionLabel>Snapshot provenance & retention</SectionLabel>
              <MetaLine
                items={[
                  `archived by ${run.provenance.archivedBy}`,
                  `schema ${run.provenance.schema}`,
                  run.provenance.snapshotHash,
                  `integrity verified ${run.provenance.snapshotVerifiedAt}`,
                ]}
              />
              <BulletList
                items={[
                  `Row — ${run.retention.rowPurgeAt}.`,
                  `Evidence images — ${run.retention.evidencePurgeAt} (${retained.length} of ${run.evidence.length} still retained).`,
                  run.retention.policy,
                ]}
              />
            </CardBody>
          </Card>
        </TabPanel>

        <TabPanel value="logs" className="p-[var(--ds-space-cozy)]">
          <ul className="flex flex-col">
            {run.logs.map((line, index) => (
              <li
                key={`${line.at}-${index}`}
                className="flex min-w-0 items-start gap-[var(--ds-space-snug)] border-b border-[color:var(--ds-border-subtle)] py-[var(--ds-space-tight)] last:border-b-0"
              >
                <span className={cn(dsText.meta, dsText.nums, "w-[76px] shrink-0 pt-px text-[color:var(--ds-fg-faint)]")}>
                  {line.at}
                </span>
                <span className={cn(dsText.caps, "w-[46px] shrink-0 pt-px", LOG_LEVEL_CLASS[line.level])}>{line.level}</span>
                <span className={cn(dsText.body, "min-w-0 flex-1 break-words text-[color:var(--ds-fg)]")}>{line.text}</span>
                {line.system && (
                  <span className={cn(dsText.caps, "shrink-0 pt-px text-[color:var(--ds-fg-muted)]")}>{line.system}</span>
                )}
              </li>
            ))}
          </ul>
        </TabPanel>

        <TabPanel value="data" className="p-[var(--ds-space-cozy)]">
          <ul className="flex flex-col">
            {run.data.map((point, index) => (
              <li
                key={`${point.field}-${index}`}
                className="flex min-w-0 flex-col gap-[var(--ds-space-hair)] border-b border-[color:var(--ds-border-subtle)] py-[var(--ds-space-snug)] last:border-b-0"
              >
                <span className="flex min-w-0 items-center gap-[var(--ds-space-snug)]">
                  {point.direction === "read" ? (
                    <ArrowDownToLine aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-read-fg)]")} />
                  ) : (
                    <ArrowUpFromLine aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-write-fg)]")} />
                  )}
                  <span className={cn(dsText.meta, "min-w-0 truncate text-[color:var(--ds-fg-muted)]")}>{point.field}</span>
                  {point.correctedFrom && (
                    <Badge tone="warning" title={`The machine read “${point.correctedFrom}”. It is kept beside the value.`}>
                      corrected
                    </Badge>
                  )}
                  {point.system && (
                    <span className={cn(dsText.caps, "shrink-0 text-[color:var(--ds-fg-muted)]")}>{point.system}</span>
                  )}
                  <span className={cn(dsText.micro, dsText.nums, "ml-auto shrink-0 text-[color:var(--ds-fg-faint)]")}>
                    {point.at ?? ""}
                  </span>
                </span>
                <span className={cn(dsText.body, dsText.nums, "break-words text-[color:var(--ds-fg)]")}>{point.value}</span>
                {point.correctedFrom && (
                  <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
                    read as <span className={dsText.nums}>{point.correctedFrom}</span> · corrected by {point.correctedBy}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </TabPanel>

        {run.members.length > 0 && (
          <TabPanel value="people" className="p-[var(--ds-space-cozy)]">
            <Table label="People this run covered">
              <THead>
                <TR>
                  <TH>Name</TH>
                  <TH>EID</TH>
                  <TH>Outcome</TH>
                  <TH>Detail</TH>
                </TR>
              </THead>
              <TBody>
                {run.members.map((member) => (
                  <TR key={member.id}>
                    <TD>{member.name}</TD>
                    <TD numeric>{member.eid ?? "—"}</TD>
                    <TD>
                      <Badge tone={member.tone === "danger" ? "danger" : member.tone === "warning" ? "warning" : "neutral"}>
                        {member.outcome}
                      </Badge>
                    </TD>
                    <TD className="max-w-[360px]">{member.detail}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TabPanel>
        )}

        <TabPanel value="evidence" className="flex flex-col gap-[var(--ds-space-base)] p-[var(--ds-space-cozy)]">
          {run.evidence.length === 0 ? (
            <EmptyState
              icon={<Camera aria-hidden className={dsIcon.lg} />}
              title="No evidence was captured"
              description="This run filed no capture. There is nothing to purge and nothing to open."
            />
          ) : (
            run.evidence.map((item, index) => (
              <EvidenceTile key={item.id} item={item} onOpen={() => setOpenCapture(index)} />
            ))
          )}
        </TabPanel>
      </Tabs>

      <PanelFooter>
        <span className={cn(dsText.meta, "max-w-[80ch] text-[color:var(--ds-fg-muted)]")}>
          Read-only. There is no retry, cancel or edit here — the code this run executed is not the code that is loaded.
        </span>
        <Button
          className="ml-auto"
          variant="primary"
          size="sm"
          icon={<RotateCw aria-hidden className={dsIcon.md} />}
          onClick={onRelaunch}
        >
          Relaunch on {workflowVersionTag(workflow)}…
        </Button>
      </PanelFooter>

      {openCapture !== null && (
        <CaptureLightbox
          captures={run.evidence.map(archivedCapture)}
          index={openCapture}
          onIndex={setOpenCapture}
          onClose={() => setOpenCapture(null)}
          subject={{ label: run.displayName ?? run.title, trace: run.traceId }}
        />
      )}
    </Panel>
  );
}

const LOG_LEVEL_CLASS: Record<"info" | "warn" | "error" | "read" | "write", string> = {
  info: "text-[color:var(--ds-fg-muted)]",
  warn: "text-[color:var(--ds-status-waiting-fg)]",
  error: "text-[color:var(--ds-danger)]",
  read: "text-[color:var(--ds-read-fg)]",
  write: "text-[color:var(--ds-write-fg)]",
};

function BumpRecordCard({ bumpId }: { bumpId: string }) {
  const record = changeRecordFor(bumpId);
  if (!record) {
    return (
      <Banner tone="warning" title="Archived by a sweep with no change record">
        This run was swept by <span className={dsText.nums}>{bumpId}</span>, and the change-record store does not hold it. The
        snapshot is intact and verifiable; what is missing is the stated reason it left the dashboard.
      </Banner>
    );
  }
  return (
    <Card>
      <CardBody className="flex flex-col gap-[var(--ds-space-snug)]">
        <div className="flex min-w-0 flex-wrap items-center gap-[var(--ds-space-snug)]">
          <SectionLabel>Archived by</SectionLabel>
          <Badge tone={record.kind === "major" ? "warning" : "neutral"}>{BUMP_KIND_LABEL[record.kind]}</Badge>
          <Badge tone={record.scope === "dashboard" ? "warning" : "info"}>{BUMP_SCOPE_LABEL[record.scope]}</Badge>
          <span className={cn(dsText.meta, dsText.nums, "ml-auto text-[color:var(--ds-fg)]")}>
            {record.fromVersion} → {record.toVersion}
          </span>
        </div>
        <p className={cn(dsText.body, "text-[color:var(--ds-fg)]")}>{record.what}</p>
        <p className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>{record.why}</p>
        <MetaLine items={[record.at, record.by, record.commit, `${record.archivedRuns} archived`]} />
      </CardBody>
    </Card>
  );
}

function EvidenceTile({ item, onOpen }: { item: ArchivedEvidenceWire; onOpen: () => void }) {
  const purged = item.retention === "purged";
  return (
    <Card>
      <CardBody className="flex min-w-0 flex-wrap items-center gap-[var(--ds-space-base)]">
        <span
          aria-hidden
          style={{ aspectRatio: captureAspect(archivedCapture(item)) }}
          className={cn(
            "flex h-[var(--ds-h-evidence-thumb)] shrink-0 items-center justify-center border bg-[var(--ds-surface-1)] rounded-[var(--ds-radius-sm)]",
            purged ? "border-dashed border-[color:var(--ds-border-strong)]" : "border-[color:var(--ds-border-subtle)]",
          )}
        >
          <Camera className={cn(dsIcon.md, "text-[color:var(--ds-fg-muted)]")} />
        </span>
        <Badge tone={item.kind === "error" ? "danger" : item.kind === "confirmation" ? "success" : "neutral"}>{item.kind}</Badge>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn(dsText.ui, "truncate text-[color:var(--ds-fg)]")}>{item.label}</span>
          <MetaLine items={[item.step, item.system?.toUpperCase(), item.capturedAt ? fmtClock(item.capturedAt) : undefined, item.ref]} />
        </span>
        {purged ? (
          <span className={cn(dsText.meta, "flex shrink-0 items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-fg-muted)]")}>
            <ImageOff aria-hidden className={dsIcon.sm} />
            {item.retentionAt}
          </span>
        ) : (
          <span className={cn(dsText.meta, "shrink-0 text-[color:var(--ds-fg-muted)]")}>{item.retentionAt}</span>
        )}
        <Button size="sm" variant={purged ? "outline" : "secondary"} icon={<Camera aria-hidden className={dsIcon.md} />} onClick={onOpen}>
          {purged ? "What it was" : "Open"}
        </Button>
      </CardBody>
    </Card>
  );
}

function RelaunchConfirmDialog({
  run,
  onCancel,
  onConfirm,
}: {
  run: ArchivedRunWire | null;
  onCancel: () => void;
  onConfirm: (run: ArchivedRunWire) => void;
}) {
  return (
    <Dialog open={run !== null} onOpenChange={(open) => !open && onCancel()}>
      {run && <RelaunchConfirmBody run={run} onCancel={onCancel} onConfirm={onConfirm} />}
    </Dialog>
  );
}

function RelaunchConfirmBody({
  run,
  onCancel,
  onConfirm,
}: {
  run: ArchivedRunWire;
  onCancel: () => void;
  onConfirm: (run: ArchivedRunWire) => void;
}) {
  const plan = useMemo(() => deriveRelaunchPlan(run), [run]);
  return (
    <DialogContent
      size="lg"
      title={`Relaunch ${run.displayName ?? run.title} on ${plan.versionTag}?`}
      description={`A fresh ${plan.workflowLabel} run from the archived input — never a resume of ${run.traceId}.`}
    >
      <DialogBody className="flex flex-col gap-[var(--ds-space-cozy)]">
        {plan.alreadyFiled.length > 0 && (
          <Banner
            tone="danger"
            title={`This run already filed ${plural(plan.alreadyFiled.length, "record")} in a real system`}
            icon={<TriangleAlert aria-hidden className={dsIcon.lg} />}
          >
            <span className="flex flex-col gap-[var(--ds-space-snug)]">
              <span>
                A relaunch does not know about them. If the work still stands, this files it a second time.
              </span>
              <Well>
                <ul className="flex flex-col gap-[var(--ds-space-hair)]">
                  {plan.alreadyFiled.map((entry) => (
                    <li key={entry.confirmation} className={cn(dsText.body, "flex min-w-0 items-baseline gap-[var(--ds-space-snug)]")}>
                      <span className={cn(dsText.caps, "w-[80px] shrink-0 text-[color:var(--ds-fg-muted)]")}>{entry.system}</span>
                      <span className="min-w-0 flex-1 truncate text-[color:var(--ds-fg)]">{entry.action}</span>
                      <span className={cn(dsText.nums, "shrink-0 text-[color:var(--ds-fg-muted)]")}>{entry.confirmation}</span>
                    </li>
                  ))}
                </ul>
              </Well>
            </span>
          </Banner>
        )}

        <Field label="What this would create">
          <Well>
            <div className="flex min-w-0 flex-col gap-[var(--ds-space-snug)]">
              <div className="flex min-w-0 flex-wrap items-center gap-[var(--ds-space-snug)]">
                <BadgeCheck aria-hidden className={cn(dsIcon.md, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
                <span className={cn(dsText.ui, "text-[color:var(--ds-fg)]")}>
                  1 {plan.workflowLabel} run on {plan.versionTag}
                </span>
                <Badge tone="neutral" className="ml-auto">
                  lands in {plan.panel}
                </Badge>
              </div>
              <MetaLine
                items={[
                  "trace id assigned at enqueue",
                  `archived run ran ${plan.archivedVersionTag}`,
                  `drives ${plan.systems.join(", ")}`,
                ]}
              />
            </div>
          </Well>
        </Field>

        <Field label="Input it replays — unchanged from the archive">
          <Well>
            <ul className="flex flex-col gap-[var(--ds-space-hair)]">
              {plan.input.map((item) => (
                <li key={item.label} className="flex min-w-0 items-baseline gap-[var(--ds-space-snug)]">
                  <span className={cn(dsText.meta, "w-[110px] shrink-0 text-[color:var(--ds-fg-muted)]")}>{item.label}</span>
                  <span className={cn(dsText.body, dsText.nums, "min-w-0 truncate text-[color:var(--ds-fg)]")}>{item.value}</span>
                </li>
              ))}
            </ul>
          </Well>
        </Field>

        {plan.cautions.length > 0 && (
          <div className="min-w-0">
            <SectionLabel className="mb-[var(--ds-space-snug)]">Decide these, rather than discover them</SectionLabel>
            <BulletList items={plan.cautions} />
          </div>
        )}
      </DialogBody>

      <DialogFooter meta={`Archived run ${run.traceId} stays exactly as it ended.`}>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" icon={<RotateCw aria-hidden className={dsIcon.md} />} onClick={() => onConfirm(run)}>
          Enqueue a new run
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function VersionsView({ onBump }: { onBump: (target: BumpTarget) => void }) {
  const rows = useMemo(() => allTopLevelRows(), []);
  const registry = useMemo(() => deriveVersionRegistry(rows), [rows]);
  const blocked = registry.filter((entry) => entry.nonTerminal > 0).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col p-[var(--ds-space-cozy)]">
      <Panel className="min-h-0 flex-1">
        <PanelHeader
          title="Versions & bumps"
          subtitle="Every workflow's current descriptor version, the runs stamped with it, and the two bump arms."
          icon={<BadgeCheck aria-hidden className={dsIcon.lg} />}
          meta={`app ${registry[0]?.appVersion ?? ""}`}
        />
        <PanelBody>
          <Banner
            tone={blocked > 0 ? "warning" : "info"}
            title={
              blocked > 0
                ? `${plural(blocked, "workflow")} ${blocked === 1 ? "has" : "have"} runs that are not terminal — a MAJOR bump on those is refused`
                : "Every listed run is terminal — a major bump can proceed anywhere"
            }
            className="m-[var(--ds-space-cozy)]"
            action={
              <Button size="sm" variant="secondary" onClick={() => onBump({ scope: "dashboard", workflowIds: [] })}>
                Dashboard update…
              </Button>
            }
          >
            A <strong>major</strong> bump moves every prior-version run out of the dashboard into the read-only archive, and it{" "}
            <strong>cannot</strong> archive a run that is still queued, running, waiting on you or parked — the bump flow lists
            them by name. A <strong>minor</strong> bump is presentation only: nothing archives, so nothing can block it.
          </Banner>
          <Table label="Workflow version registry">
            <THead>
              <TR>
                <TH>Workflow</TH>
                <TH align="right">Version</TH>
                <TH align="right">At current</TH>
                <TH align="right">Older major</TH>
                <TH align="right">Not terminal</TH>
                <TH align="right">Archived</TH>
                <TH align="right">Bump</TH>
              </TR>
            </THead>
            <TBody>
              {registry.map((entry) => (
                <TR key={entry.workflowId}>
                  <TD>
                    <span className="flex items-baseline gap-[var(--ds-space-snug)]">
                      <span className={cn(dsText.nums, dsText.micro, "text-[color:var(--ds-fg-muted)]")}>{entry.code}</span>
                      <span className={cn(dsText.ui, "text-[color:var(--ds-fg)]")}>{entry.label}</span>
                    </span>
                  </TD>
                  <TD align="right" numeric>
                    v{entry.currentVersion}
                  </TD>
                  <TD align="right" numeric>
                    {entry.atCurrentVersion}
                  </TD>
                  <TD
                    align="right"
                    numeric
                    className={entry.atPriorVersion > 0 ? "text-[color:var(--ds-status-waiting-fg)]" : undefined}
                  >
                    {entry.atPriorVersion}
                  </TD>
                  <TD align="right">
                    <CountBadge value={entry.nonTerminal} tone={entry.nonTerminal > 0 ? "warning" : "neutral"} />
                  </TD>
                  <TD align="right" numeric>
                    {entry.archived}
                  </TD>
                  <TD align="right">
                    <Button size="sm" variant="outline" onClick={() => onBump({ scope: "workflow", workflowIds: [entry.workflowId] })}>
                      Bump…
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>

          <div className="p-[var(--ds-space-cozy)]">
            <SectionLabel className="mb-[var(--ds-space-snug)]">Change records</SectionLabel>
            <div className="flex flex-col gap-[var(--ds-space-base)]">
              {DEMO_CHANGE_RECORDS.map((record) => (
                <Card key={record.id}>
                  <CardBody className="flex min-w-0 flex-col gap-[var(--ds-space-tight)]">
                    <div className="flex min-w-0 flex-wrap items-center gap-[var(--ds-space-snug)]">
                      <Badge tone={record.kind === "major" ? "warning" : "neutral"}>{record.kind}</Badge>
                      <Badge tone={record.scope === "dashboard" ? "warning" : "info"}>{BUMP_SCOPE_LABEL[record.scope]}</Badge>
                      <span className={cn(dsText.nums, dsText.meta, "text-[color:var(--ds-fg)]")}>
                        {record.fromVersion} → {record.toVersion}
                      </span>
                      <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>{record.at}</span>
                      <span className={cn(dsText.nums, dsText.micro, "ml-auto text-[color:var(--ds-fg-faint)]")}>
                        {record.commit} · {record.archivedRuns} archived
                      </span>
                    </div>
                    <p className={cn(dsText.body, "text-[color:var(--ds-fg)]")}>{record.what}</p>
                    <p className={cn(dsText.body, "text-[color:var(--ds-fg-muted)]")}>{record.why}</p>
                  </CardBody>
                </Card>
              ))}
            </div>
          </div>
        </PanelBody>
      </Panel>
    </div>
  );
}

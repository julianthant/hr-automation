import { useCallback, useRef } from "react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  FileText,
  Info,
  ScanText,
  Search,
  SearchX,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  MemberOutcomePending,
  MemberOutcomeWord,
  PROPOSED_STATUS,
  StatusBadge,
  statusText,
  type ProposedStatus,
} from "./demo-status";
import { panelKindSpec, rowExplanationOf, rowVariantSpec } from "./demo-catalog";
import {
  Chip,
  IconButton,
  MetaLine,
  Popover,
  PopoverContent,
  PopoverTrigger,
  dsBorder,
  dsClip,
  dsFocus,
  dsIcon,
  dsMotion,
  dsRadius,
  dsSize,
  dsSurface,
  dsText,
} from "./demo-ui";
import { FooterActions, OutcomeActionButton, RowContextMenu, type DemoActionHandler } from "./DemoActions";
import { rowInBucket, type StatusBucket } from "./DemoShell";
import { DEMO_DAY, dayLabel } from "./demo-days";
import { demoNowMs, fmtDayLabel, plural } from "./demo-wire";
import {
  bandsFor,
  DEMO_ROWS,
  effectiveStatus,
  fmtElapsed,
  gateAge,
  groupCounts,
  recordCountsFromStream,
  recordStream,
  isSettledRow,
  linkedGroupSummary,
  visibleMemberIds,
  orderedMemberIds, orderedMembers,
  sortDemoRows,
  type DemoRecord,
  type DemoRow,
  type DemoSortKey,
} from "./demo-data";

export type DemoFilter = StatusBucket;
export type DemoView = { kind: "queue" } | { kind: "drill"; groupId: string };

export interface DemoQueueState {
  view: DemoView;
  filter: DemoFilter;
  selectedId: string;
  checkedIds: ReadonlySet<string>;
  expandedGroups: ReadonlySet<string>;
  openWells: ReadonlySet<string>;
  sort: DemoSortKey;
  selectMode: boolean;
  bulkIds: ReadonlySet<string>;
  tick: number;
  panelWorkflow?: string;
}

export interface DemoQueueHandlers {
  onSelect: (id: string) => void;
  onAction: DemoActionHandler;
  onFilter: (f: DemoFilter) => void;
  onDrillIn: (groupId: string) => void;
  onBack: () => void;
  onToggleGroup: (groupId: string) => void;
  onToggleWell: (groupId: string) => void;
  onOpenPanel: (workflow: string, id: string) => void;
  onToggleBulk: (id: string) => void;
}

export function computeVisibleIds(
  rows: DemoRow[],
  state: Pick<DemoQueueState, "view" | "filter" | "expandedGroups" | "sort">,
): string[] {
  if (state.view.kind === "drill") return orderedMemberIds(state.view.groupId);
  const ids: string[] = [];
  for (const band of bandsFor(rows.filter((r) => rowInBucket(r, state.filter)))) {
    for (const row of sortDemoRows(band.rows, state.sort)) {
      ids.push(row.id);
      if (row.rowType === "group") ids.push(...visibleMemberIds(row, state.expandedGroups));
    }
  }
  return ids;
}

function FactChipView({
  label,
  value,
  arrowTo,
  warn,
  fullRow,
  className,
  grow = 1,
}: NonNullable<DemoRow["facts"]>[number] & { className?: string; grow?: number }) {
  const full = [label, value, arrowTo && `→ ${arrowTo}`].filter(Boolean).join(" ");
  return (
    <span
      className={cn(fullRow ? "w-full" : grow > 0 ? "max-w-full" : "shrink-0", className)}
      style={
        fullRow
          ? { flexGrow: 1, flexShrink: 0, flexBasis: "100%" }
          : grow > 0
            ? { flexGrow: 1, flexShrink: 0, flexBasis: "max-content" }
            : undefined
      }
    >
      <Chip label={label} tone={warn ? "warning" : "neutral"} title={full} className="w-full max-w-full">
        {arrowTo ? (
          <span className="inline-flex min-w-0 items-center gap-[var(--ds-space-tight)]">
            <span className="min-w-0 truncate">{value}</span>
            <ArrowRight aria-hidden className="size-2.5 shrink-0 text-[color:var(--ds-fg-muted)]" />
            <span className="truncate text-[color:var(--ds-fg)]">{arrowTo}</span>
          </span>
        ) : (
          value
        )}
      </Chip>
    </span>
  );
}

function DemoStatusCounts({ counts }: { counts: ReturnType<typeof groupCounts> }) {
  const tallies: { key: ProposedStatus; n: number }[] = [
    { key: "verifiedDone", n: counts.done + counts.warnings },
    { key: "running", n: counts.running },
    { key: "queued", n: counts.queued },
    { key: "waiting", n: counts.waiting },
    { key: "parked", n: counts.parked },
    { key: "failed", n: counts.failed },
  ];
  return (
    <>
      {tallies.map(({ key, n }) => {
        const always = key === "verifiedDone" || key === "running" || key === "queued";
        if (!always && n <= 0) return null;
        const spec = PROPOSED_STATUS[key];
        const Icon = spec.icon;
        return (
          <span
            key={key}
            aria-label={`${n} ${spec.label.toLowerCase()}`}
            title={spec.label}
            className={cn(
              "inline-flex shrink-0 items-center gap-[var(--ds-space-tight)] whitespace-nowrap",
              dsText.flush,
              n === 0 ? "text-[color:var(--ds-fg-faint)]" : spec.soloTone,
            )}
          >
            <Icon
              aria-hidden
              className={cn(dsIcon.sm, "shrink-0", n === 0 ? "text-[color:var(--ds-fg-faint)]" : spec.iconClass)}
            />
            <span className={cn(dsText.nums, "font-medium")}>{n}</span>
          </span>
        );
      })}
    </>
  );
}

function MicroSteps({ row }: { row: DemoRow }) {
  return (
    <span
      className="inline-flex h-[var(--ds-h-xs)] shrink-0 items-center gap-[3px]"
      title={row.steps.map((s) => `${s.label}${s.durationSec ? ` ${fmtElapsed(s.durationSec)}` : ""} (${s.state})`).join(" · ")}
      aria-label={`Steps: ${row.steps.map((s) => `${s.label} ${s.state}`).join(", ")}`}
    >
      {row.steps.map((s, i) => (
        <span
          key={i}
          aria-hidden
          className={cn(
            "h-1.5 w-2.5 rounded-full",
            s.state === "done" && "bg-success",
            s.state === "current" && "bg-primary animate-pulse motion-reduce:animate-none",
            s.state === "pending" && "bg-border",
            s.state === "failed" && "bg-destructive",
            (s.state === "waiting" || s.state === "cancelled") && "bg-warning",
          )}
        />
      ))}
    </span>
  );
}

const MEMBER_GRID =
  "grid grid-cols-[var(--ds-w-row-indent)_minmax(0,1fr)_var(--ds-w-member-detail)_var(--ds-w-member-eid)]";

const MEMBER_WELL_PAD = "px-[var(--ds-space-snug)]";

function memberDetailHeading(group: DemoRow): string {
  return group.workflow.memberOutcomes ? "Outcome" : "Detail";
}

function MemberDetailCell({ row }: { row: DemoRow }) {
  const outcome = row.memberOutcomeSpec;
  if (outcome) return <MemberOutcomeWord outcome={outcome} />;
  if (row.workflow.memberOutcomes) {
    return <MemberOutcomePending />;
  }
  return (
    <span
      className={cn(
        dsText.meta,
        dsText.nums,
        "min-w-0 truncate",
        row.status === "failed" && row.containment !== "rejected"
          ? "text-[color:var(--ds-status-failed-fg)]"
          : "text-[color:var(--ds-fg-muted)]",
      )}
    >
      {row.memberFact ?? "—"}
    </span>
  );
}

const MEMBER_STATUS_ICON: Record<ProposedStatus, { icon: typeof CheckCircle2; cls: string }> = Object.fromEntries(
  (Object.keys(PROPOSED_STATUS) as ProposedStatus[]).map((s) => [
    s,
    { icon: PROPOSED_STATUS[s].icon, cls: PROPOSED_STATUS[s].iconClass },
  ]),
) as Record<ProposedStatus, { icon: typeof CheckCircle2; cls: string }>;

type RowChipTone = "neutral" | "info" | "warning" | "violet";

const ROW_CHIP_TONE: Record<RowChipTone, string> = {
  neutral: "border-[color:var(--ds-recess-border)] bg-[var(--ds-recess-bg)] text-[color:var(--ds-recess-fg-quiet)]",
  info: "border-[color:var(--ds-info-border)] bg-[var(--ds-info-bg)] text-[color:var(--ds-info-fg)]",
  warning: "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)] text-[color:var(--ds-status-waiting-fg)]",
  violet: "border-[color:var(--ds-status-parked-border)] bg-[var(--ds-status-parked-bg)] text-[color:var(--ds-status-parked-fg)]",
};

const rowChip = (tone: RowChipTone, extra?: string): string =>
  cn(
    "inline-flex shrink-0 items-center border text-ellipsis",
    dsClip.token,
    "h-[var(--ds-h-xs)] gap-[var(--ds-space-tight)] px-[var(--ds-space-snug)]",
    dsRadius.sm,
    dsText.micro,
    dsText.flush,
    ROW_CHIP_TONE[tone],
    extra,
  );

function headerChips(
  row: DemoRow,
  checked: ReadonlySet<string>,
  tick: number,
): ReactNode {
  const status = effectiveStatus(row);
  return (
    <>
      {Object.entries(row.resolvedInstance).some(([, v]) => v === "test") && (
        <span
          title={`Ran against the TEST instance of ${Object.entries(row.resolvedInstance)
            .filter(([, v]) => v === "test")
            .map(([k]) => k)
            .join(", ")} — nothing here reached production.`}
          className={rowChip("info", cn(dsText.caps, "tracking-[var(--ds-tracking-caps)]"))}
        >
          test
        </span>
      )}
      {row.dryRun && (
        <span
          title="Dry run — this rehearsal reads the systems and writes nothing."
          className={rowChip("violet", cn(dsText.caps, "tracking-[var(--ds-tracking-caps)]"))}
        >
          dry run
        </span>
      )}
      {(() => {
        const authored = row.warnings;
        const fromMembers =
          !authored && row.rowType === "group"
            ? (() => {
                const n = groupCounts(row.id).warnings;
                return n > 0
                  ? {
                      count: n,
                      first: `${n} ${n === 1 ? "member finished with a warning" : "members finished with warnings"}`,
                    }
                  : undefined;
              })()
            : undefined;
        const fromStatus =
          !authored && !fromMembers && status === "doneWarnings"
            ? { count: 1, first: row.outcome.text || "Finished with warnings" }
            : undefined;
        const warn = authored ?? fromMembers ?? fromStatus;
        if (!warn) return null;
        return (
          <span title={warn.first} className={rowChip("warning")}>
            <AlertTriangle aria-hidden className={dsIcon.sm} />
            {warn.count}
          </span>
        );
      })()}
      {row.rowType === "member" && checked.has(row.id) && (
        <span title="Marked checked by you" className="inline-flex shrink-0 items-center text-[color:var(--ds-success-fg)]">
          <CheckCircle2 aria-hidden className={dsIcon.md} />
          <span className="sr-only">checked</span>
        </span>
      )}
      {status === "running" && row.rowType !== "group" && <MicroSteps row={row} />}
      <StatusBadge status={status} age={gateAge(row, tick)} hideIcon />
    </>
  );
}

function RowInfo({ row }: { row: DemoRow }) {
  const spec = rowVariantSpec(row);
  const panel = panelKindSpec(row);
  const ex = rowExplanationOf(row);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          size="xs"
          label={`What is this row? — ${spec.name}`}
          icon={<Info aria-hidden className={dsIcon.sm} />}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") e.stopPropagation();
          }}
          className="text-[color:var(--ds-fg-faint)] hover:text-[color:var(--ds-fg)] data-[state=open]:text-[color:var(--ds-fg)]"
        />
      </PopoverTrigger>
      <PopoverContent title={spec.name} side="bottom" align="start" width="md">
        <div className="flex flex-col gap-[var(--ds-space-base)]">
          <p className={cn(dsText.body, "leading-relaxed text-[color:var(--ds-fg)]")}>{ex.doing}</p>
          <p className={cn(dsText.body, "leading-relaxed text-[color:var(--ds-fg-secondary)]")}>{ex.panel}</p>
          <p className={cn(dsText.body, "leading-relaxed text-[color:var(--ds-fg-secondary)]")}>{ex.why}</p>
          {ex.constraint && (
            <p
              className={cn(
                dsText.body,
                "border-l pl-[var(--ds-space-base)] leading-relaxed",
                "border-[color:var(--ds-border-loud)] text-[color:var(--ds-fg-secondary)]",
              )}
            >
              {ex.constraint}
            </p>
          )}
          <MetaLine items={[spec.rowType, panel.name, `${row.wfLabel} · ${row.trace}`]} tone="faint" />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function sublineFor(row: DemoRow): { tone: string; text: string } | null {
  const status = effectiveStatus(row);
  if (status === "failed" && row.error) return { tone: "text-[color:var(--ds-status-failed-fg)]", text: row.error };
  if (status === "waiting" && row.gate) {
    return {
      tone: "text-[color:var(--ds-status-waiting-fg)]",
      text:
        row.gate.kind === "identity" && row.gate.candidates?.[0] && row.gate.candidates[1]
          ? `${row.gate.title} — ${row.gate.candidates[0].name} vs ${row.gate.candidates[1].name}`
          : row.gate.title,
    };
  }
  if (status === "parked") return { tone: "text-[color:var(--ds-status-parked-fg)]", text: row.outcome.text };
  if (status === "cancelled") return { tone: "text-[color:var(--ds-fg-muted)]", text: "Cancelled by you — nothing written" };
  if (status === "running" && row.liveText) return { tone: "text-[color:var(--ds-status-running-fg)]", text: row.liveText };
  if (row.rowType === "group" && row.ocrPhase) return { tone: "text-[color:var(--ds-fg-muted)]", text: row.ocrPhase };
  if (row.rowType === "group" && !isSettledRow(row))
    return {
      tone: status === "waiting" ? "text-[color:var(--ds-status-waiting-fg)]" : "text-[color:var(--ds-fg-muted)]",
      text: row.outcome.text,
    };
  return null;
}

function groupSublineSuppressed(row: DemoRow, membersVisible: boolean): boolean {
  return row.rowType === "group" && membersVisible;
}

function RowFooterLine({
  row,
  handlers,
  elapsed,
}: {
  row: DemoRow;
  handlers: DemoQueueHandlers;
  elapsed?: string;
}) {
  const showId = row.subtitle && row.subtitle !== row.title;
  const timing = elapsed ?? row.duration ?? undefined;
  return (
    <div
      className={cn(
        "flex items-start gap-[var(--ds-space-base)] border-t px-[var(--ds-space-cozy)] py-[var(--ds-space-tight)]",
        dsBorder.subtle,
        "bg-[var(--ds-recess-bg)]",
      )}
    >
      <div
        className={cn(
          dsText.meta,
          dsText.nums,
          "flex min-h-[var(--ds-h-sm)] min-w-0 flex-1 flex-wrap items-center",
          "gap-x-[var(--ds-space-base)] gap-y-[var(--ds-space-hair)] text-[color:var(--ds-fg-muted)]",
        )}
      >
        <span className="whitespace-nowrap">{row.time}</span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center border px-[var(--ds-space-tight)]",
            "h-[var(--ds-h-xs)]",
            dsRadius.sm,
            dsBorder.base,
            "border-[color:var(--ds-recess-border)] bg-transparent",
          )}
        >
          #{row.run}
        </span>
        {showId && (
          <span className="whitespace-nowrap text-[color:var(--ds-fg-secondary)]" title={row.subtitle}>
            {row.subtitle}
          </span>
        )}
        {timing && <span className="whitespace-nowrap">{timing}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-[var(--ds-space-hair)] pt-[var(--ds-space-hair)]">
        <FooterActions row={row} onAction={handlers.onAction} />
      </div>
      <span className="sr-only">{`Right-click or press m for every command on ${row.displayName ?? (row.title || row.trace)}`}</span>
    </div>
  );
}

function useAttentionAnnounce(status: ProposedStatus) {
  const previous = useRef(status);
  return useCallback((node: HTMLDivElement | null) => {
    if (!node || previous.current === status) return;
    previous.current = status;
    if (status !== "waiting" && status !== "failed") return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lift = "0 calc(-1 * var(--ds-travel-sm))";
    const motion = node.animate([
      { translate: "0 0" },
      { translate: lift, offset: 0.2 },
      { translate: lift, offset: 0.8 },
      { translate: "0 0" },
    ], { duration: 1120, easing: "ease-in-out" });
    return () => motion.cancel();
  }, [status]);
}

function revealRow(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

export function DemoRowCard({
  row,
  state,
  handlers,
}: {
  row: DemoRow;
  state: DemoQueueState;
  handlers: DemoQueueHandlers;
}) {
  const selected = state.selectedId === row.id;
  const status = effectiveStatus(row);
  const announce = useAttentionAnnounce(status);
  const subline = sublineFor(row);
  const elapsed = row.elapsedSec !== undefined ? fmtElapsed(row.elapsedSec + state.tick) : undefined;
  const isGroup = row.rowType === "group";
  const counts = isGroup ? groupCounts(row.id) : null;
  const memberCount = row.memberIds?.length ?? 0;
  const StatusIcon = PROPOSED_STATUS[status].icon;
  const linked = linkedGroupSummary(row);
  const membersVisible = isGroup && memberCount > 0;
  const sub = groupSublineSuppressed(row, membersVisible) ? null : subline;

  return (
    <div ref={announce} className="px-[var(--ds-space-cozy)] pt-[var(--ds-space-snug)] first:pt-[var(--ds-space-cozy)]">
      <RowContextMenu row={row} onAction={handlers.onAction}>
        <div
          onClick={() => handlers.onSelect(row.id)}
          role="button"
          tabIndex={0}
          aria-pressed={selected}
          aria-label={`${row.displayName ?? row.title} — ${statusText(status, gateAge(row, state.tick)).toLowerCase()}`}
          ref={selected ? revealRow : undefined}
          data-demo-row-id={row.id}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handlers.onSelect(row.id);
            }
          }}
          className={cn(
            "group relative flex cursor-pointer flex-col overflow-hidden border",
            dsRadius.lg,
            dsMotion.base,
            dsSurface.card,
            dsFocus,
            selected ? dsBorder.loud : dsBorder.base,
          )}
        >
          <div
            className={cn(
              "grid min-w-0 grid-cols-[var(--ds-w-row-indent)_minmax(0,1fr)] items-start",
              "gap-y-[var(--ds-space-snug)] px-[var(--ds-space-cozy)] py-[var(--ds-space-snug)]",
            )}
          >
            <div className="col-start-1 row-start-1 flex h-[var(--ds-h-xs)] items-center">
              <StatusIcon
                aria-hidden
                className={cn(dsIcon.md, "shrink-0", PROPOSED_STATUS[status].iconClass)}
              />
            </div>
            <div className="col-start-2 row-start-1 flex min-w-0 flex-nowrap items-center gap-x-[var(--ds-space-base)]">
              <div className="flex min-w-0 flex-1 items-center gap-[var(--ds-space-snug)]">
                {state.selectMode && (
                  <input
                    type="checkbox"
                    checked={state.bulkIds.has(row.id)}
                    aria-label={`Select ${row.displayName || row.title || row.trace} for a bulk command`}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => handlers.onToggleBulk(row.id)}
                    className={cn("size-3.5 shrink-0 accent-[var(--ds-accent)]", dsFocus)}
                  />
                )}
                <span
                  data-demo-row-title
                  title={row.displayName ? `Named by you — subject is ${row.title}` : undefined}
                  className={cn(
                    dsText.title,
                    "min-w-0 truncate font-semibold text-[color:var(--ds-fg)]",
                    row.containment === "rejected" && "italic font-normal text-[color:var(--ds-fg-muted)]",
                  )}
                >
                  {row.displayName ?? row.title}
                </span>
                {row.wfLabel !== state.panelWorkflow && (
                  <span className={rowChip("neutral", cn(dsText.caps, "tracking-[var(--ds-tracking-caps)]"))}>{row.wfLabel}</span>
                )}
                <RowInfo row={row} />
              </div>
              <div className="ml-auto flex shrink-0 flex-nowrap items-center justify-end gap-[var(--ds-space-snug)]">
                {headerChips(row, state.checkedIds, state.tick)}
              </div>
            </div>

            {row.memberPreview && row.groupNoun && !membersVisible && (
              <div className={cn(dsText.meta, "col-start-2 truncate text-[color:var(--ds-fg-muted)]")} title={row.memberPreview}>
                {row.memberPreview}
              </div>
            )}

            {sub && (
              <div
                className={cn(
                  dsText.meta,
                  "col-start-2 flex min-w-0 flex-wrap items-center gap-x-[var(--ds-space-base)] gap-y-[var(--ds-space-tight)]",
                  sub.tone,
                )}
              >
                <span className="min-w-0 flex-1 truncate">{sub.text}</span>
                <OutcomeActionButton
                  row={row}
                  onAction={handlers.onAction}
                  className="ml-auto shrink-0"
                  omitKeys={
                    status === "failed"
                      ? ["open-failure", "reupload"]
                      : status === "parked"
                        ? ["open-park"]
                        : status === "waiting"
                          ? ["open-gate"]
                          : undefined
                  }
                />
              </div>
            )}

            {isGroup && counts && (memberCount > 0 ? (
              <div className="col-span-2 flex flex-col gap-[var(--ds-space-base)]">
                <GroupMemberList row={row} state={state} handlers={handlers} />
              </div>
            ) : null)}

            {row.records && row.records.length > 0 && (
              <div className="col-span-2 flex flex-col gap-[var(--ds-space-base)]">
                <RecordStreamList row={row} state={state} handlers={handlers} />
              </div>
            )}

            {(() => {
              const parent = row.linkedParentId ? DEMO_ROWS[row.linkedParentId] : undefined;
              const review = row.reviewRunId ? DEMO_ROWS[row.reviewRunId] : undefined;
              const hasRedirect = Boolean(linked || parent || review);
              const hasFacts = Boolean(row.facts && row.facts.length > 0);
              const hasPeople = row.extractedCount !== undefined;
              if (!hasRedirect && !hasFacts && !hasPeople) return null;

              const linkedStatus =
                linked &&
                (() => {
                  const target = DEMO_ROWS[linked.targetId];
                  if (linked.total === 1 && target) return redirectStatusWord(target);
                  return linked.done === linked.total ? "done" : `${linked.done} done`;
                })();

              const tableAligned =
                membersVisible || Boolean(row.records && row.records.length > 0);

              return (
                <div
                  className={cn(
                    "flex w-full min-w-0 flex-wrap items-center",
                    "gap-x-[var(--ds-space-snug)] gap-y-[var(--ds-space-tight)]",
                    tableAligned ? cn("col-span-2", MEMBER_WELL_PAD) : "col-start-2",
                  )}
                >
                  {linked && linkedStatus && (
                    <PanelRedirectChip
                      label={linked.panel}
                      status={linkedStatus}
                      title={`Open the ${linked.panel} panel — ${linked.total === 1 ? "this run lives" : "these runs live"} there, not under this row`}
                      onOpen={() => handlers.onOpenPanel(linked.panel, linked.targetId)}
                    />
                  )}
                  {parent && <ParentBackChip row={row} handlers={handlers} />}
                  {!parent && review && <LinkedReviewChip row={row} handlers={handlers} />}
                  {hasPeople && (
                    <span className={cn(rowChip("neutral", "font-medium"), "shrink-0")}>
                      <Users aria-hidden className={cn(dsIcon.sm, "text-[color:var(--ds-fg-muted)]")} />
                      {plural(row.extractedCount!, "person", "people")}
                    </span>
                  )}
                  {row.facts?.map((f, i) => {
                    return (
                      <FactChipView
                        key={i}
                        {...f}
                        grow={hasRedirect ? 0 : 1}
                      />
                    );
                  })}
                </div>
              );
            })()}
          </div>

          <RowFooterLine row={row} handlers={handlers} elapsed={elapsed} />
        </div>
      </RowContextMenu>
    </div>
  );
}

const linkChip = (): string =>
  cn(
    "inline-flex cursor-pointer items-center border",
    dsClip.token,
    "h-[var(--ds-h-xs)] gap-[var(--ds-space-snug)] px-[var(--ds-space-base)]",
    dsRadius.sm,
    dsText.meta,
    dsText.flush,
    dsFocus,
    dsMotion.fast,
    "border-[color:var(--ds-recess-border)] bg-[var(--ds-recess-bg)] text-[color:var(--ds-fg-muted)] hover:text-[color:var(--ds-fg)]",
  );

function redirectStatusWord(row: DemoRow): string {
  return statusText(effectiveStatus(row)).toLowerCase();
}

function PanelRedirectChip({
  label,
  status,
  title,
  onOpen,
  fill,
}: {
  label: string;
  status: string;
  title: string;
  onOpen: () => void;
  fill?: boolean;
}) {
  return (
    <button
      type="button"
      data-demo-row-link
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      title={title}
      aria-label={title}
      className={cn(
        linkChip(),
        "min-w-max justify-start",
        fill ? "w-full" : "flex-1",
      )}
    >
      <span className="whitespace-nowrap">
        {label} · {status}
      </span>
      <ArrowUpRight aria-hidden className="size-3 shrink-0" />
    </button>
  );
}

function ParentBackChip({ row, handlers }: { row: DemoRow; handlers: DemoQueueHandlers }) {
  const parent = row.linkedParentId ? DEMO_ROWS[row.linkedParentId] : undefined;
  if (!parent) return null;
  return (
    <PanelRedirectChip
      label={parent.wfLabel}
      status={redirectStatusWord(parent)}
      title={`${parent.wfLabel} · ${parent.title} — the run that delegated this one`}
      onOpen={() => handlers.onOpenPanel(parent.wfLabel, parent.id)}
    />
  );
}

function LinkedReviewChip({
  row,
  handlers,
  fill,
}: {
  row: DemoRow;
  handlers: DemoQueueHandlers;
  fill?: boolean;
}) {
  const target = row.reviewRunId ? DEMO_ROWS[row.reviewRunId] : undefined;
  if (!target) return null;
  return (
    <PanelRedirectChip
      label="OCR Review"
      status={redirectStatusWord(target)}
      title="Open the OCR panel and select this packet's review row — the records live there, not here"
      onOpen={() => handlers.onOpenPanel(target.wfLabel, target.id)}
      fill={fill}
    />
  );
}

const disclosureLink = cn(
  dsText.meta,
  "inline-flex cursor-pointer items-center gap-[var(--ds-space-tight)]",
  dsFocus,
  dsMotion.fast,
  "text-[color:var(--ds-fg-muted)] hover:text-[color:var(--ds-fg)]",
);

function filterWord(filter: DemoFilter): string {
  if (filter === "needsYou") return "waiting on you or write parked";
  return PROPOSED_STATUS[filter as ProposedStatus].label.toLowerCase();
}

export const MEMBER_WELL_LINES = 5;
export const MEMBER_WELL_OPEN_LINES = 20;

export function canViewAllMembers(memberCount: number): boolean {
  return memberCount > MEMBER_WELL_LINES;
}

function PersonWell({
  children,
  open,
  header,
  footer,
  embedded,
}: {
  children: ReactNode;
  open?: boolean;
  header?: ReactNode;
  footer?: ReactNode;
  embedded?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden border bg-[var(--ds-surface-1)]",
        embedded ? "border-x-0 border-[color:var(--ds-border)]" : dsBorder.strong,
        !embedded && dsRadius.md,
      )}
    >
      {header}
      <div
        className={cn(
          "min-h-0 divide-y overflow-y-auto",
          "divide-[color:var(--ds-border-subtle)]",
          open ? "max-h-[var(--ds-h-member-well-open)]" : "max-h-[var(--ds-h-member-well)]",
        )}
      >
        {children}
      </div>
      {footer}
    </div>
  );
}

function PersonLine({
  icon: Icon,
  iconClass,
  name,
  nameClass,
  detail,
  eid,
  selected,
  onClick,
  title,
  arriving,
}: {
  icon: typeof CheckCircle2;
  iconClass?: string;
  name: string;
  nameClass?: string;
  detail: ReactNode;
  eid?: string;
  selected?: boolean;
  onClick?: (e: ReactMouseEvent) => void;
  title?: string;
  arriving?: boolean;
}) {
  const body = (
    <>
      <Icon aria-hidden className={cn(dsIcon.sm, "shrink-0", iconClass)} />
      <span className={cn("min-w-0 truncate text-[color:var(--ds-fg)]", nameClass)}>{name}</span>
      {detail}
      <span className={cn(dsText.meta, dsText.nums, "min-w-0 truncate text-right text-[color:var(--ds-fg-muted)]")}>
        {eid ?? "—"}
      </span>
    </>
  );
  const shape = cn(
    MEMBER_GRID,
    MEMBER_WELL_PAD,
    "w-full items-center text-left",
    "h-[var(--ds-h-member-line)] gap-x-[var(--ds-space-base)]",
    dsText.body,
    arriving && cn(dsMotion.enter, "starting:translate-y-[var(--ds-travel-md)] starting:opacity-0"),
  );
  if (!onClick) {
    return (
      <div title={title} className={shape}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        shape,
        "cursor-pointer",
        dsFocus,
        dsMotion.fast,
        "hover:bg-[var(--ds-surface-3)]",
        selected && "bg-[var(--ds-surface-selected)]",
      )}
    >
      {body}
    </button>
  );
}

function RecordStreamList({
  row,
  state,
  handlers,
}: {
  row: DemoRow;
  state: DemoQueueState;
  handlers: DemoQueueHandlers;
}) {
  const stream = recordStream(row, state.tick);
  if (stream.total === 0) return null;

  const counts = recordCountsFromStream(stream);
  const readIds = stream.read.map((r) => r.id);
  const wellOpen = state.openWells.has(row.id);
  const canExpand = readIds.length > MEMBER_WELL_LINES;
  const nowMs = demoNowMs(state.tick);

  const disclosures =
    canExpand ? (
      <button
        type="button"
        aria-expanded={wellOpen}
        onClick={(e) => {
          e.stopPropagation();
          handlers.onToggleWell(row.id);
        }}
        className={disclosureLink}
      >
        {wellOpen ? <ChevronUp aria-hidden className={dsIcon.sm} /> : <ChevronDown aria-hidden className={dsIcon.sm} />}
        {wellOpen ? "Collapse" : "Expand"}
      </button>
    ) : null;

  return (
    <PersonWell
      embedded
      open={wellOpen && canExpand}
      header={
        <div className="shrink-0 border-b border-[color:var(--ds-border-subtle)] bg-[var(--ds-surface-2)]">
          <div
            className={cn(
              MEMBER_GRID,
              MEMBER_WELL_PAD,
              "min-h-[var(--ds-h-member-line)] items-center gap-x-[var(--ds-space-base)] py-[var(--ds-space-tight)]",
              dsText.meta,
            )}
          >
            <div className="col-span-4 flex min-w-0 flex-wrap items-center gap-[var(--ds-space-cozy)]">
              <DemoStatusCounts counts={counts} />
              {counts.rejected > 0 && (
                <span
                  className="inline-flex min-w-0 items-center gap-[var(--ds-space-tight)] truncate text-[color:var(--ds-fg-muted)]"
                  title={`${counts.rejected} blocked — excluded from approve`}
                >
                  <SearchX aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
                  <span className={dsText.nums}>{counts.rejected}</span> blocked
                </span>
              )}
              <span
                className="inline-flex min-w-0 items-center gap-[var(--ds-space-tight)] truncate text-[color:var(--ds-fg-muted)]"
                title={`${stream.read.length} of ${stream.total} people reported by the extraction`}
              >
                <ScanText aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
                <span className={dsText.nums}>
                  {stream.read.length} of {stream.total}
                </span>{" "}
                read
              </span>
            </div>
          </div>
          <div
            className={cn(
              MEMBER_GRID,
              MEMBER_WELL_PAD,
              "h-[var(--ds-h-member-line)] items-center gap-x-[var(--ds-space-base)]",
              dsText.meta,
              "text-[color:var(--ds-fg-faint)]",
            )}
          >
            <span className="col-span-2 col-start-1 truncate">Name</span>
            <span className="col-start-3 truncate">Detail</span>
            <span className="col-start-4 truncate text-right">EID</span>
          </div>
        </div>
      }
      footer={
        canExpand ? (
          <div
            className={cn(
              "grid shrink-0 border-t border-[color:var(--ds-border-subtle)] bg-[var(--ds-surface-2)]",
              "grid-cols-1",
              "[&>button]:h-[var(--ds-h-member-line)] [&>button]:w-full [&>button]:justify-center",
            )}
          >
            {disclosures}
          </div>
        ) : undefined
      }
    >
      {stream.read.map((rec) => (
        <PersonLine
          key={rec.id}
          arriving={
            stream.streaming &&
            rec.readAt !== undefined &&
            nowMs - Date.parse(rec.readAt) < RECORD_ARRIVAL_WINDOW_MS
          }
          icon={RECORD_STATE_ICON[rec.state].icon}
          iconClass={RECORD_STATE_ICON[rec.state].cls}
          name={rec.name}
          title={`${rec.name} — ${rec.pageNote}`}
          detail={
            <span className={cn(dsText.meta, "min-w-0 truncate text-[color:var(--ds-fg-muted)]")}>
              {rec.pageNote ?? `page ${rec.page}`}
            </span>
          }
          eid={rec.eid}
        />
      ))}
    </PersonWell>
  );
}

const RECORD_ARRIVAL_WINDOW_MS = 4000;

const RECORD_STATE_ICON: Record<DemoRecord["state"], { icon: typeof CheckCircle2; cls: string }> = {
  ready: { icon: CheckCircle2, cls: "text-[color:var(--ds-status-verified-done-fg)]" },
  warn: { icon: CircleAlert, cls: "text-[color:var(--ds-status-done-warnings-fg)]" },
  blocked: { icon: SearchX, cls: "text-[color:var(--ds-status-failed-fg)]" },
};

function GroupMemberList({ row, state, handlers }: { row: DemoRow; state: DemoQueueState; handlers: DemoQueueHandlers }) {
  const members = orderedMembers(row.id);
  const wellOpen = state.openWells.has(row.id);
  const canExpand = members.length > MEMBER_WELL_LINES;
  const canOpenFullList = canViewAllMembers(members.length);
  const counts = groupCounts(row.id);
  const checkedCount = members.filter(m => state.checkedIds.has(m.id)).length;
  const memberCount = members.length;

  const disclosures = (
    <>
      {canExpand && (
        <button
          type="button"
          aria-expanded={wellOpen}
          onClick={(e) => {
            e.stopPropagation();
            handlers.onToggleWell(row.id);
          }}
          className={disclosureLink}
        >
          {wellOpen ? <ChevronUp aria-hidden className={dsIcon.sm} /> : <ChevronDown aria-hidden className={dsIcon.sm} />}
          {wellOpen ? "Collapse" : "Expand"}
        </button>
      )}
      {canOpenFullList && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handlers.onDrillIn(row.id);
          }}
          className={disclosureLink}
        >
          <ArrowRight aria-hidden className={dsIcon.sm} />
          {row.workflowId === "oath-signature" ? "View all signers" : "View full list"}
        </button>
      )}
    </>
  );

  if (members.length === 0) {
    return null;
  }

  return (
    <PersonWell
      embedded
      open={wellOpen && canExpand}
      header={
        <div className="shrink-0 border-b border-[color:var(--ds-border-subtle)] bg-[var(--ds-surface-2)]">
          <div
            className={cn(
              MEMBER_GRID,
              MEMBER_WELL_PAD,
              "min-h-[var(--ds-h-member-line)] items-center gap-x-[var(--ds-space-base)] py-[var(--ds-space-tight)]",
              dsText.meta,
            )}
          >
            <div className="col-span-4 flex min-w-0 items-center gap-[var(--ds-space-cozy)]">
              <div className="flex min-w-0 flex-wrap items-center gap-[var(--ds-space-cozy)]">
                <DemoStatusCounts counts={counts} />
                {counts.rejected > 0 && (
                  <span
                    className="inline-flex min-w-0 items-center gap-[var(--ds-space-tight)] truncate text-[color:var(--ds-fg-muted)]"
                    title={`${counts.rejected} rejected — never became work and excluded from the rollup`}
                  >
                    <SearchX aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
                    <span className={dsText.nums}>{counts.rejected}</span> rejected
                  </span>
                )}
                {checkedCount > 0 && (
                  <span
                    className="inline-flex items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-success-fg)]"
                    aria-label={`${checkedCount} of ${memberCount} checked by you`}
                    title="How many of these you have marked checked"
                  >
                    <CheckCircle2 aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
                    <span className={dsText.nums}>
                      {checkedCount}/{memberCount}
                    </span>
                  </span>
                )}
              </div>
            </div>
          </div>
          <div
            className={cn(
              MEMBER_GRID,
              MEMBER_WELL_PAD,
              "h-[var(--ds-h-member-line)] items-center gap-x-[var(--ds-space-base)]",
              dsText.meta,
              "text-[color:var(--ds-fg-faint)]",
            )}
          >
            <span className="col-span-2 col-start-1 truncate">Name</span>
            <span className="col-start-3 truncate">{memberDetailHeading(row)}</span>
            <span className="col-start-4 truncate text-right">EID</span>
          </div>
        </div>
      }
      footer={
        (canExpand || canOpenFullList) ? (
          <div
            className={cn(
              "grid shrink-0 border-t border-[color:var(--ds-border-subtle)] bg-[var(--ds-surface-2)]",
              canExpand && canOpenFullList ? "grid-cols-2" : "grid-cols-1",
              "[&>button]:h-[var(--ds-h-member-line)] [&>button]:w-full [&>button]:justify-center",
              "[&>button+button]:border-l [&>button+button]:border-[color:var(--ds-border-subtle)]",
            )}
          >
            {disclosures}
          </div>
        ) : undefined
      }
    >
      {members.map(m => {
        const { id } = m;
        const spec = MEMBER_STATUS_ICON[m.status];
        return (
          <PersonLine
            key={id}
            icon={m.containment === "rejected" ? SearchX : spec.icon}
            iconClass={m.containment === "rejected" ? "text-[color:var(--ds-fg-muted)]" : spec.cls}
            name={m.title}
            nameClass={m.containment === "rejected" ? "italic text-[color:var(--ds-fg-muted)]" : undefined}
            detail={<MemberDetailCell row={m} />}
            eid={m.eid}
            selected={state.selectedId === id}
            onClick={(e) => {
              e.stopPropagation();
              handlers.onSelect(id);
            }}
          />
        );
      })}
    </PersonWell>
  );
}

const DRILL_GRID = "grid grid-cols-[1rem_minmax(0,1fr)_var(--ds-w-member-eid)_var(--ds-w-member-detail)_2.5rem]";

function DrillIn({ groupId, state, handlers }: { groupId: string; state: DemoQueueState; handlers: DemoQueueHandlers }) {
  const group = DEMO_ROWS[groupId];
  const members = orderedMembers(groupId);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          "flex shrink-0 items-start border-b",
          dsBorder.subtle,
          "gap-[var(--ds-space-snug)] px-[var(--ds-space-cozy)] py-[var(--ds-space-snug)]",
        )}
      >
        <IconButton
          size="sm"
          label="Back to queue"
          onClick={handlers.onBack}
          icon={<ArrowLeft aria-hidden className={dsIcon.md} />}
        />
        <span className={cn(dsText.title, "min-w-0 flex-1 [overflow-wrap:anywhere] font-semibold text-[color:var(--ds-fg)]")}>
          {group?.title ?? "Group unavailable"}
        </span>
        <span className="relative ml-auto w-32 shrink-0">
          <Search
            aria-hidden
            className={cn(dsIcon.sm, "pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[color:var(--ds-fg-muted)]")}
          />
          <input
            aria-label="Search members"
            placeholder="name / EID…"
            className={cn(
              "w-full border pl-6 pr-[var(--ds-space-base)]",
              "h-[var(--ds-h-sm)]",
              dsRadius.md,
              dsText.meta,
              dsFocus,
              dsMotion.fast,
              dsBorder.strong,
              "bg-[var(--ds-surface-2)] text-[color:var(--ds-fg)] placeholder:text-[color:var(--ds-fg-faint)]",
            )}
          />
        </span>
      </div>
      <div
        aria-hidden
        className={cn(
          DRILL_GRID,
          dsText.caps,
          "shrink-0 items-center border-b bg-[var(--ds-recess-bg)]",
          dsBorder.subtle,
          "h-[var(--ds-h-xs)] gap-x-[var(--ds-space-base)] px-[var(--ds-space-cozy)] text-[color:var(--ds-fg-muted)]",
        )}
      >
        <span />
        <span>Person</span>
        <span>EID</span>
        <span>{group && memberDetailHeading(group)}</span>
        <span className="text-right">Took</span>
      </div>
      <div
        role="listbox"
        aria-label="Group members, attention first"
        className="min-h-0 flex-1 divide-y divide-[color:var(--ds-border-subtle)] overflow-y-auto"
      >
        {members.map(m => {
          const { id } = m;
          const rejected = m.containment === "rejected";
          const spec = MEMBER_STATUS_ICON[m.status];
          const Icon = rejected ? SearchX : spec.icon;
          const isSel = state.selectedId === id;
          return (
            <button
              key={id}
              type="button"
              role="option"
              aria-selected={isSel}
              data-demo-row-id={id} ref={isSel ? revealRow : undefined}
              onClick={() => handlers.onSelect(id)}
              className={cn(
                DRILL_GRID,
                "w-full cursor-pointer items-center text-left",
                "h-[var(--ds-h-row)] gap-x-[var(--ds-space-base)] px-[var(--ds-space-cozy)]",
                dsText.body,
                dsFocus,
                dsMotion.fast,
                "hover:bg-[var(--ds-surface-3)]",
                isSel && "bg-[var(--ds-surface-selected)]",
              )}
            >
              <Icon aria-hidden className={cn(dsIcon.md, rejected ? "text-[color:var(--ds-fg-muted)]" : spec.cls)} />
              <span className="flex min-w-0 items-center gap-[var(--ds-space-snug)]">
                <span
                  className={cn(
                    "truncate font-medium text-[color:var(--ds-fg)]",
                    rejected && "italic font-normal text-[color:var(--ds-fg-muted)]",
                  )}
                >
                  {m.title}
                </span>
                {state.checkedIds.has(id) && (
                  <CheckCircle2 aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-success-fg)]")} />
                )}
              </span>
              <span className={cn(dsText.meta, dsText.nums, "text-[color:var(--ds-fg-muted)]")}>{m.eid ?? "—"}</span>
              <MemberDetailCell row={m} />
              <span className={cn(dsText.meta, dsText.nums, "text-right text-[color:var(--ds-fg-muted)]")}>{m.duration ?? "—"}</span>
            </button>
          );
        })}
      </div>
      <div
        className={cn(
          "flex shrink-0 items-center justify-end border-t bg-[var(--ds-recess-bg)]",
          dsBorder.subtle,
          dsText.meta,
          "px-[var(--ds-space-cozy)] py-[var(--ds-space-snug)]",
          "text-[color:var(--ds-fg-muted)]",
        )}
      >
        sorted attention-first
      </div>
    </div>
  );
}

export function DemoQueue({
  rows,
  state,
  handlers,
  workflowLabel,
  day = DEMO_DAY,
}: {
  rows: DemoRow[];
  state: DemoQueueState;
  handlers: DemoQueueHandlers;
  workflowLabel: string;
  day?: string;
}) {
  const inView = rows.filter((r) => rowInBucket(r, state.filter));
  const isToday = day === DEMO_DAY;
  const bands = bandsFor(inView);
  const finished = bands.find((b) => b.key === "finished")?.rows ?? [];
  const digest = {
    done: finished.filter((r) => effectiveStatus(r) === "verifiedDone").length,
    warned: finished.filter((r) => effectiveStatus(r) === "doneWarnings").length,
    failed: finished.filter((r) => effectiveStatus(r) === "failed").length,
    cancelled: finished.filter((r) => effectiveStatus(r) === "cancelled").length,
  };

  if (state.view.kind === "drill") {
    return (
      <section aria-label="Group triage" className={cn("flex min-h-0 flex-col overflow-hidden border", dsRadius.lg, dsBorder.base, dsSurface.card)}>
        <DrillIn groupId={state.view.groupId} state={state} handlers={handlers} />
      </section>
    );
  }

  return (
    <section aria-label="Queue" className={cn("flex min-h-0 flex-col overflow-hidden border", dsRadius.lg, dsBorder.base, dsSurface.card)}>
      <div
        className={cn(
          "flex shrink-0 items-center border-b",
          dsSize.hBar,
          dsBorder.subtle,
          dsText.meta,
          "gap-[var(--ds-space-snug)] px-[var(--ds-space-cozy)] text-[color:var(--ds-fg-muted)]",
        )}
      >
        <h2 className={cn(dsText.title, "min-w-0 truncate font-semibold text-[color:var(--ds-fg)]")}>{workflowLabel}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {inView.length === 0 && (
          <div
            className={cn(
              "mx-[var(--ds-space-cozy)] mt-[var(--ds-space-cozy)] flex flex-col items-start border border-dashed",
              "gap-[var(--ds-space-snug)] px-[var(--ds-space-loose)] py-[var(--ds-space-section)]",
              dsRadius.lg,
              dsBorder.base,
            )}
          >
            <span className={cn(dsText.ui, "inline-flex items-center gap-[var(--ds-space-snug)] font-semibold text-[color:var(--ds-fg)]")}>
              <FileText aria-hidden className={cn(dsIcon.md, "text-[color:var(--ds-fg-muted)]")} />
              {state.filter === "all"
                ? `No ${workflowLabel} runs on ${fmtDayLabel(`${day}T12:00:00`)}`
                : state.filter === "needsYou"
                  ? `No ${workflowLabel} runs need your attention`
                  : `No ${workflowLabel} runs are ${filterWord(state.filter)}`}
            </span>
            <p className={cn(dsText.body, "max-w-[52ch] leading-relaxed text-[color:var(--ds-fg-muted)]")}>
              {state.filter === "all"
                ? "It is registered and can be run — there is simply nothing on this day."
                : "Nothing matches this filter."}
            </p>
            <p className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
              {state.filter === "all"
                ? "Start one with Start a run, or pick another workflow."
                : "Clear the filter to see all runs."}
            </p>
          </div>
        )}
        {bands.map((band) => {
          if (band.rows.length === 0) return null;
          return (
            <div key={band.key}>
              <div
                className={cn(
                  dsText.caps,
                  "mx-[var(--ds-space-cozy)] mt-[var(--ds-space-loose)] mb-[var(--ds-space-snug)] flex items-center gap-[var(--ds-space-base)]",
                  band.key === "attention"
                    ? "text-[color:var(--ds-status-waiting-fg)]"
                    : "text-[color:var(--ds-fg-muted)]",
                )}
              >
                {band.key === "finished" && !isToday ? "Finished" : band.label}
                <span
                  className={cn(
                    dsText.nums,
                    dsText.micro,
                    "inline-flex h-[var(--ds-h-xs)] items-center rounded-full border px-[var(--ds-space-snug)]",
                    band.key === "attention" ? "border-[color:var(--ds-status-waiting-border)]" : dsBorder.base,
                  )}
                >
                  {band.rows.length}
                </span>
                <span aria-hidden className="h-px flex-1 bg-[var(--ds-border-subtle)]" />
              </div>
              {band.key === "finished" && state.filter === "all" && (
                <div
                  className={cn(
                    dsText.meta,
                    "mx-[var(--ds-space-cozy)] mt-[var(--ds-space-base)] flex flex-wrap items-center border border-dashed",
                    "gap-x-[var(--ds-space-cozy)] gap-y-[var(--ds-space-tight)] px-[var(--ds-space-cozy)] py-[var(--ds-space-snug)]",
                    dsRadius.md,
                    dsBorder.base,
                    "text-[color:var(--ds-fg-muted)]",
                  )}
                >
                  <span className="font-semibold text-[color:var(--ds-fg-secondary)]">{isToday ? "Today:" : `${dayLabel(day)}:`}</span>
                  <span>
                    <span className="font-semibold text-[color:var(--ds-success-fg)]">{digest.done}</span> verified
                  </span>
                  {digest.warned > 0 && (
                    <span className="text-[color:var(--ds-status-waiting-fg)]">
                      <span className="font-semibold">{digest.warned}</span> with warnings
                    </span>
                  )}
                  {digest.failed > 0 && (
                    <span className="text-[color:var(--ds-status-failed-fg)]">
                      <span className="font-semibold">{digest.failed}</span> failed
                    </span>
                  )}
                  {digest.cancelled > 0 && (
                    <span>
                      <span className="font-semibold">{digest.cancelled}</span> cancelled
                    </span>
                  )}
                </div>
              )}
              {sortDemoRows(band.rows, state.sort, state.tick).map((row) => (
                <DemoRowCard key={row.id} row={row} state={state} handlers={handlers} />
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

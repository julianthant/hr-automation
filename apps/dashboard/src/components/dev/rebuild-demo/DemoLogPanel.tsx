import { flushSync } from "react-dom";
import { useScopedState } from "@/components/hooks/useScopedState";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Clock3,
  ChevronLeft,
  ChevronRight,
  CircleSlash,
  ClipboardList,
  CornerDownRight,
  Eye,
  FileText,
  GitBranch,
  ImageOff,
  Info,
  Loader2,
  Pause,
  Receipt,
  RotateCcw,
  ScrollText,
  Search,
  ShieldCheck,
  TriangleAlert,
  UserRoundSearch,
  Users,
  X,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IconActionButton } from "@/components/shared/IconActionButton";
import { MemberOutcomePending, MemberOutcomeWord, StatusBadge, type ProposedStatus } from "./demo-status";
import { panelKindOf, panelKindSpec, rowVariantSpec } from "./demo-catalog";
import { BannerActions, OutcomeActionButton, ParkResolutions, type DemoActionHandler } from "./DemoActions";
import { ContextRail, ContextRailSpine, useContextRail } from "./DemoContextRail";
import { CaptureLightbox, PageFacsimile, ReceiptCapturesSection, SystemChip } from "./DemoEvidence";
import { RunProvenanceBar } from "./DemoRunIdentity";
import {
  candidateCaptureFor,
  reviewPageFacsimile,
  type DemoCapture,
  type DemoFailureRecord,
} from "./demo-evidence-wire";
import {
  actionsAt,
  agoSeconds,
  buildRecordCorrections,
  fmtClock,
  plural,
  tabsFor as tabsForKind,
  TAB_LABEL,
  type ActionDescriptorWire,
  type DemoTab,
  type GateCandidateSpec,
  type RecordCorrectionWire,
} from "./demo-wire";
import {
  Badge,
  Button,
  CompareCard,
  CompareGrid,
  FloatingSurface,
  IconButton,
  Kbd,
  LockedValue,
  MetaLine,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  ValueField,
  dsBorder,
  dsClip,
  dsFocus,
  dsIcon,
  dsLayer,
  dsMotion,
  dsRadius,
  dsSize,
  dsText,
} from "./demo-ui";
import { ReceiptView, runReceiptFor } from "./DemoReceipt";
import { InlineFailureRecord, failureRecordFor } from "./DemoFailure";
import { ParkResolveDialog, SettlingPanel, isParkResolution, type ParkResolveState } from "./DemoParkResolve";
import type { DemoCommandSettling } from "./demo-commands";
import {
  DEMO_ROWS,
  effectiveStatus,
  fmtElapsed,
  gateAge,
  gateWaitSec,
  LIVE_SEQUENCE,
  memberAttentionIds,
  orderedMemberIds,
  sharedMemberPipeline,
  type DemoDataPoint,
  type DemoLine,
  type DemoRecord,
  type DemoRecordCheck,
  type DemoRecordField,
  type DemoRow,
  type DemoStep,
  type LineKind,
} from "./demo-data";

const NOOP = () => {};

const PANEL_OMITS_OUTCOME_ACTIONS = ["open-park"] as const;

export type { DemoTab } from "./demo-wire";

const TERMINAL: ProposedStatus[] = ["verifiedDone", "doneWarnings", "failed", "cancelled"];

export function tabsFor(row: DemoRow): DemoTab[] {
  return row.detailSurfaces ?? tabsForKind(row);
}

export function defaultTabFor(row: DemoRow): DemoTab {
  const kind = panelKindOf(row);
  const status = effectiveStatus(row);
  if (status === "failed" && failureRecordFor(row)) return "logs";
  if (kind === "review") return "review";
  if (kind === "group") {
    const attention = (row.memberIds ?? []).some((id) => {
      const m = DEMO_ROWS[id];
      return m && m.containment !== "rejected" && (m.status === "failed" || m.status === "waiting" || m.status === "doneWarnings");
    });
    if (attention || status === "waiting") return "people";
    return TERMINAL.includes(status) ? "receipt" : "logs";
  }
  return TERMINAL.includes(status) ? "receipt" : "logs";
}

export interface DemoLogPanelProps {
  row: DemoRow;
  tab: DemoTab | null;
  onTab: (t: DemoTab) => void;
  onSelect: (id: string) => void;
  onOpenPanel: (workflow: string, id: string) => void;
  checkedIds: ReadonlySet<string>;
  onToggleChecked: (id: string) => void;
  onAction: DemoActionHandler;
  tick: number;
  liveCount: number;
}

const LINE_ICON: Record<LineKind, { icon: typeof Check; cls: string }> = {
  nav: { icon: ArrowRight, cls: "text-log-slate" },
  search: { icon: Search, cls: "text-log-slate" },
  read: { icon: ArrowDownToLine, cls: "text-[color:var(--ds-read-fg)]" },
  write: { icon: ArrowUpFromLine, cls: "text-[color:var(--ds-write-fg)]" },
  ok: { icon: Check, cls: "text-success" },
  error: { icon: X, cls: "text-destructive" },
  warn: { icon: TriangleAlert, cls: "text-warning" },
  pause: { icon: Pause, cls: "text-warning" },
  event: { icon: Zap, cls: "text-[color:var(--ds-fg-muted)]" },
};

const MEMBER_ROW_ICON: Record<ProposedStatus, { icon: typeof Check; cls: string }> = {
  verifiedDone: { icon: CheckCircle2, cls: "text-success" },
  doneWarnings: { icon: TriangleAlert, cls: "text-warning" },
  running: { icon: Loader2, cls: "text-primary animate-spin motion-reduce:animate-none" },
  queued: { icon: Clock3, cls: "text-muted-foreground" },
  waiting: { icon: ClipboardList, cls: "text-warning" },
  parked: { icon: Pause, cls: "text-log-violet" },
  failed: { icon: X, cls: "text-destructive" },
  cancelled: { icon: Ban, cls: "text-warning" },
};

const LINE_TONE: Partial<Record<LineKind, string>> = {
  ok: "text-success",
  error: "text-destructive",
  warn: "text-warning",
};

function Pill({ dir, label, value }: { dir: "read" | "write"; label: string; value: string }) {
  const read = dir === "read";
  const Icon = read ? ArrowDownToLine : ArrowUpFromLine;
  return (
    <span
      className={cn(
        "mr-[var(--ds-space-tight)] inline-flex shrink-0 items-center border",
        dsClip.token,
        "h-[var(--ds-h-xs)] gap-[var(--ds-space-tight)] px-[var(--ds-space-snug)]",
        dsRadius.sm,
        dsText.micro,
        read
          ? "border-[color:var(--ds-read-border)] bg-[var(--ds-read-bg)] text-[color:var(--ds-read-fg)]"
          : "border-[color:var(--ds-write-border)] bg-[var(--ds-write-bg)] text-[color:var(--ds-write-fg)]",
      )}
    >
      <Icon aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
      {label} <span className={cn(dsText.nums, dsClip.text)}>{value}</span>
    </span>
  );
}

const CANDIDATE_ROWS = 5;

function CandidateCard({
  candidate,
  onOpenCapture,
}: {
  candidate: GateCandidateSpec;
  onOpenCapture: (capture: DemoCapture) => void;
}) {
  const capture = candidateCaptureFor(candidate.captureId);
  return (
    <CompareCard rows={CANDIDATE_ROWS}>
      <span className={cn(dsText.caps, "text-[color:var(--ds-fg-muted)]")}>{candidate.heading}</span>
      <span className={cn(dsText.ui, "min-w-0 truncate font-semibold text-[color:var(--ds-fg)]")} title={candidate.name}>
        {candidate.name}
      </span>
      <span className={cn(dsText.meta, dsText.nums, "min-w-0 truncate text-[color:var(--ds-fg-secondary)]")} title={candidate.sub}>
        {candidate.sub}
      </span>
      <span className={cn(dsText.meta, "min-w-0 text-[color:var(--ds-fg-muted)]")}>
        {candidate.matchedOn ? `matched on ${candidate.matchedOn}` : ""}
      </span>
      <span className="flex flex-col justify-end pt-[var(--ds-space-tight)]">
        {capture ? (
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            onClick={() => onOpenCapture(capture)}
            icon={<Camera aria-hidden className={dsIcon.sm} />}
          >
            See this candidate
          </Button>
        ) : (
          <span
            className={cn(
              dsText.meta,
              "inline-flex items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-fg-faint)]",
            )}
          >
            <ImageOff aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
            No capture — this was never on a page
          </span>
        )}
      </span>
    </CompareCard>
  );
}

function InlineDecision({
  row,
  tick,
  onAction,
  anchorRef,
}: {
  row: DemoRow;
  tick: number;
  onAction: DemoActionHandler;
  anchorRef?: (node: HTMLElement | null) => void;
}) {
  const gate = row.gate;
  const [capture, setCapture] = useState<DemoCapture | null>(null);
  if (!gate) return null;

  const parked = gate.kind === "parked";
  const Icon = parked ? Pause : gate.kind === "identity" ? UserRoundSearch : ClipboardList;
  const fg = parked ? "text-[color:var(--ds-status-parked-fg)]" : "text-[color:var(--ds-status-waiting-fg)]";
  const staged = row.data.filter((d) => d.dir === "write" && d.staged).length;

  return (
    <div
      ref={anchorRef}
      tabIndex={-1}
      data-demo-decision={gate.kind}
      aria-label={`Decision — ${gate.title}`}
      className={cn(
        "mx-[var(--ds-space-cozy)] my-[var(--ds-space-base)] ml-5 border p-[var(--ds-space-cozy)]",
        dsRadius.lg,
        dsFocus,
        "border-[length:var(--ds-border-w-rail)]",
        parked
          ? "border-[color:var(--ds-status-parked-border)] bg-[var(--ds-status-parked-bg)]"
          : "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)]",
      )}
    >
      <div className="flex items-center gap-[var(--ds-space-snug)]">
        <Icon aria-hidden className={cn(dsIcon.md, "shrink-0", fg)} />
        <span className={cn(dsText.ui, "min-w-0 truncate font-semibold", fg)}>{gate.title}</span>
        <span className={cn(dsText.meta, dsText.nums, "ml-auto shrink-0 whitespace-nowrap opacity-85", fg)}>
          open {gateAge(row, tick)} · since {fmtClock(gate.openedAt)}
        </span>
      </div>

      <p className={cn(dsText.body, "mt-[var(--ds-space-tight)] pl-5 leading-relaxed text-[color:var(--ds-fg-muted)]")}>
        {gate.note}
      </p>

      <div className="flex flex-col gap-[var(--ds-space-base)] pl-5">
        {gate.candidates && gate.candidates.length > 0 && (
          <>
            <CompareGrid rows={CANDIDATE_ROWS} min="14rem" className="mt-[var(--ds-space-base)]">
              {gate.candidates.map((c) => (
                <CandidateCard key={c.heading} candidate={c} onOpenCapture={setCapture} />
              ))}
            </CompareGrid>
            <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
              {staged > 0
                ? `The run is held here. ${staged} write${staged === 1 ? "" : "s"} ${staged === 1 ? "is" : "are"} staged and ${staged === 1 ? "goes" : "go"} nowhere until you pick.`
                : "The run is held here and has written nothing. It cannot go past this step until you pick."}
            </span>
          </>
        )}

        {gate.staged && (
          <div
            className={cn(
              "mt-[var(--ds-space-base)] border p-[var(--ds-space-base)]",
              dsRadius.md,
              "border-[color:var(--ds-border)] bg-[var(--ds-surface-1)]",
            )}
          >
            {gate.staged.map((s) => (
              <div key={s.field} className="flex items-center gap-[var(--ds-space-snug)] py-[var(--ds-space-hair)]">
                <ArrowUpFromLine aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
                <span className={cn(dsText.meta, "w-32 shrink-0 truncate text-[color:var(--ds-fg-muted)]")}>{s.field}</span>
                <span className={cn(dsText.body, dsText.nums, "min-w-0 flex-1 truncate text-[color:var(--ds-fg)]")}>{s.value}</span>
                <SystemChip system={s.system} />
                {s.unconfirmed ? (
                  <Badge tone="warning" title="Sent to UCPath, but we never read the outcome back">
                    unconfirmed
                  </Badge>
                ) : (
                  <Badge tone="warning">staged</Badge>
                )}
              </div>
            ))}
          </div>
        )}

        <ParkResolutions row={row} onAction={onAction} />
        <BannerActions row={row} onAction={onAction} />
      </div>

      {capture && (
        <CaptureLightbox
          captures={[capture]}
          index={0}
          onIndex={NOOP}
          onClose={() => setCapture(null)}
          subject={{ label: row.displayName ?? row.title, trace: row.trace }}
        />
      )}
    </div>
  );
}

function FailureCardView({ row }: { row: DemoRow }) {
  if (!row.failCard) return null;
  return (
    <div className="mx-3 my-1.5 ml-11 rounded-lg border border-destructive/40 bg-destructive/6 px-3 py-2 text-[12px]">
      <div className="mb-0.5 text-[11.5px] font-semibold text-destructive">{row.failCard.title}</div>
      <div className="text-[11px] text-muted-foreground">{row.failCard.meta}</div>
    </div>
  );
}

const STEP_TONE: Record<DemoStep["state"], { bar: string; text: string; dot: string }> = {
  done: { bar: "bg-success/55", text: "text-success", dot: "bg-success" },
  current: { bar: "bg-primary/70", text: "text-primary", dot: "bg-primary" },
  waiting: { bar: "bg-warning/60", text: "text-warning", dot: "bg-warning" },
  failed: { bar: "bg-destructive/65", text: "text-destructive", dot: "bg-destructive" },
  cancelled: { bar: "bg-warning/40", text: "text-warning", dot: "bg-warning" },
  pending: { bar: "bg-border", text: "text-muted-foreground", dot: "bg-border" },
};

function Timeline({ row, tick }: { row: DemoRow; tick: number }) {
  const steps = row.steps;
  if (steps.length === 0) return null;

  const active = steps.reduce((a, s) => a + (s.durationSec ?? 0), 0);
  const gateSec = gateWaitSec(row, tick) ?? 0;
  const waitingIndex = row.gate ? steps.findIndex((s) => s.state === "waiting") : -1;
  const orphanGate = Boolean(row.gate) && waitingIndex === -1;
  const total = steps.length + (orphanGate ? 1 : 0);

  return (
    <div className="px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]">
      <div className="flex items-stretch gap-[var(--ds-space-hair)]">
        {steps.map((s, i) => {
          const tone = STEP_TONE[s.state];
          const timed = s.durationSec !== undefined;
          const isWait = i === waitingIndex;
          const anchorRight = total > 2 && i >= total - 2;
          return (
            <div key={s.label} className="group relative min-w-0 flex-1 basis-0">
              <div className="flex min-w-0 items-center gap-1">
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    tone.dot,
                    (s.state === "current" || isWait) && "animate-pulse motion-reduce:animate-none",
                  )}
                />
                <span className={cn(dsClip.text, dsText.micro, s.state === "pending" ? "text-muted-foreground" : tone.text)}>{s.label}</span>
              </div>
              <button
                type="button"
                onClick={NOOP}
                aria-label={
                  isWait
                    ? `${s.label} — waiting on you, ${fmtElapsed(gateSec)}`
                    : `${s.label} — ${s.state}${timed ? `, ${fmtElapsed(s.durationSec ?? 0)}` : ""}`
                }
                className={cn(
                  "mt-[var(--ds-space-tight)] block w-full",
                  "h-[var(--ds-h-timeline-bar)]",
                  dsRadius.xs,
                  dsFocus,
                  dsMotion.base,
                  "hover:brightness-125",
                  isWait
                    ? "bg-[repeating-linear-gradient(45deg,var(--color-warning)_0_4px,transparent_4px_8px)] opacity-70"
                    : s.state === "pending"
                      ? "border border-[color:var(--ds-border-strong)] bg-transparent"
                      : tone.bar,
                  !isWait && !timed && s.state !== "pending" && "opacity-70",
                )}
              />
              <div className="mt-[var(--ds-space-hair)] flex min-w-0 items-baseline gap-[var(--ds-space-tight)]">
                <span
                  className={cn(
                    dsClip.text,
                    dsText.micro,
                    dsText.nums,
                    isWait ? "text-warning" : "text-muted-foreground",
                  )}
                >
                  {isWait ? gateAge(row, tick) : timed ? fmtElapsed(s.durationSec ?? 0) : ""}
                </span>
                {s.attempts && s.attempts > 1 && (
                  <span className={cn(dsText.micro, dsText.nums, "shrink-0 font-bold text-warning")}>×{s.attempts}</span>
                )}
              </div>

              {(s.keyLines || timed || isWait) && (
                <span
                  className={cn(
                    "absolute top-full z-50 mt-1 hidden w-60 rounded-lg border border-border bg-popover p-2.5 text-left shadow-lg group-hover:block group-focus-within:block",
                    anchorRight ? "right-0" : "left-0",
                  )}
                >
                  <span className="mb-1 block text-[11.5px] font-semibold text-foreground">{s.label}</span>
                  <span className="flex items-center justify-between text-[10.5px]">
                    <span className="text-muted-foreground">Status</span>
                    <span className={cn("font-mono", tone.text)}>{s.state}</span>
                  </span>
                  {isWait ? (
                    <span className="flex items-center justify-between text-[10.5px]">
                      <span className="text-muted-foreground">Waiting</span>
                      <span className="font-mono text-warning">{fmtElapsed(gateSec)}</span>
                    </span>
                  ) : (
                    timed && (
                      <span className="flex items-center justify-between text-[10.5px]">
                        <span className="text-muted-foreground">Took</span>
                        <span className="font-mono text-secondary-foreground">{fmtElapsed(s.durationSec ?? 0)}</span>
                      </span>
                    )
                  )}
                  {s.system && (
                    <span className="flex items-center justify-between text-[10.5px]">
                      <span className="text-muted-foreground">System</span>
                      <span className="font-mono text-secondary-foreground">{s.system}</span>
                    </span>
                  )}
                  {s.attempts && s.attempts > 1 && (
                    <span className="flex items-center justify-between text-[10.5px]">
                      <span className="text-muted-foreground">Attempts</span>
                      <span className="font-mono text-warning">{s.attempts}</span>
                    </span>
                  )}
                  {s.keyLines && (
                    <span className="mt-1.5 flex flex-col border-t border-border/60 pt-1.5 font-mono text-[10px] leading-relaxed text-secondary-foreground">
                      {s.keyLines.map((l) => (
                        <span key={l}>{l}</span>
                      ))}
                    </span>
                  )}
                  {s.hasShot && <span className="mt-1 block text-[10.5px] text-info">Step screenshot →</span>}
                </span>
              )}
            </div>
          );
        })}

        {orphanGate && (
          <div className="group relative min-w-0 flex-1 basis-0">
            <div className="flex min-w-0 items-center gap-1">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning animate-pulse motion-reduce:animate-none" />
              <span className="min-w-0 truncate text-[10.5px] text-warning">Waiting on you</span>
            </div>
            <span
              aria-hidden
              title={`Waiting ${fmtElapsed(gateSec)}`}
              className="mt-1 block h-2 w-full rounded-[3px] bg-[repeating-linear-gradient(45deg,var(--color-warning)_0_4px,transparent_4px_8px)] opacity-70"
            />
            <span className="mt-0.5 block truncate font-mono text-[9.5px] tabular-nums text-warning">{gateAge(row, tick)}</span>
          </div>
        )}
      </div>

      <div className="mt-1.5 flex items-baseline gap-2 border-t border-border/40 pt-1 font-mono text-[9.5px] text-muted-foreground">
        <span>{row.time}</span>
        <span aria-hidden className="h-px flex-1 bg-border/50" />
        <span className="tabular-nums">
          {fmtElapsed(active)} working{row.gate ? ` · ${gateAge(row, tick)} waiting on you` : ""}
        </span>
      </div>
    </div>
  );
}

function SharedPipelineStrip({ row }: { row: DemoRow }) {
  const fills = sharedMemberPipeline(row);
  if (!fills) return null;
  return (
    <div className={cn("border-t px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]", dsBorder.subtle)}>
      <div
        className={cn(
          dsText.caps,
          "mb-[var(--ds-space-snug)] flex items-center gap-[var(--ds-space-snug)] text-[color:var(--ds-fg-muted)]",
        )}
      >
        Shared member pipeline
        <span className={cn(dsText.nums, "normal-case tracking-normal")}>{plural(fills[0].total, "person", "people")} · identical steps</span>
      </div>
      <div className="flex items-stretch gap-[3px]">
        {fills.map((f) => (
          <div key={f.label} className="min-w-0 flex-1">
            <div className="flex min-w-0 items-baseline gap-[var(--ds-space-tight)]">
              <span className={cn(dsText.micro, dsText.nums, "shrink-0 text-[color:var(--ds-fg-muted)]")}>
                {f.done}/{f.total}
              </span>
              <span className={cn(dsText.meta, "min-w-0 truncate text-[color:var(--ds-fg-secondary)]")}>{f.label}</span>
            </div>
            <span
              aria-label={`${f.label} — ${f.done} of ${f.total} done${f.attention > 0 ? `, ${f.attention} needing you` : ""}`}
              className={cn("mt-[var(--ds-space-tight)] flex h-2 w-full overflow-hidden bg-[var(--ds-surface-2)]", dsRadius.xs)}
            >
              <span className="bg-[var(--ds-success-fg)] opacity-75" style={{ flexGrow: Math.max(f.done, 0.001) }} />
              <span className="bg-[var(--ds-status-waiting-fg)]" style={{ flexGrow: Math.max(f.attention, 0.001) }} />
              <span className="bg-[var(--ds-status-running-fg)] opacity-80" style={{ flexGrow: Math.max(f.running, 0.001) }} />
              <span className="bg-transparent" style={{ flexGrow: Math.max(f.total - f.done - f.attention - f.running, 0.001) }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function PanelKindInfo({
  row,
  variantName,
  panelName,
}: {
  row: DemoRow;
  variantName: string;
  panelName: string;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          size="xs"
          variant="ghost"
          label={`What kind of row and panel this is — ${variantName} in a ${panelName}`}
          icon={<Info aria-hidden className={dsIcon.sm} />}
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 data-[state=open]:bg-[var(--ds-surface-3)] data-[state=open]:text-[color:var(--ds-fg)]"
        />
      </PopoverTrigger>
      <PopoverContent title={variantName} description={`Opens in a ${panelName}`} side="bottom" align="end" width="md">
        <MetaLine items={[row.wfLabel, row.trace]} tone="faint" />
      </PopoverContent>
    </Popover>
  );
}

function DecisionNotice({
  row,
  tick,
  onGo,
  onDismiss,
}: {
  row: DemoRow;
  tick: number;
  onGo: () => void;
  onDismiss: () => void;
}) {
  const gate = row.gate;
  if (!gate) return null;
  const parked = gate.kind === "parked";
  const Icon = parked ? Pause : gate.kind === "identity" ? UserRoundSearch : ClipboardList;
  const fg = parked ? "text-[color:var(--ds-status-parked-fg)]" : "text-[color:var(--ds-status-waiting-fg)]";

  return (
    <FloatingSurface
      role="status"
      className={cn(
        "absolute bottom-[var(--ds-space-cozy)] left-[var(--ds-space-cozy)] overflow-hidden",
        "w-[var(--ds-w-popover-md)] max-w-[calc(100%-2*var(--ds-space-cozy))]",
        dsLayer.sticky,
        dsMotion.enter,
        "starting:translate-y-[var(--ds-travel-md)] starting:opacity-0",
        parked ? "border-[color:var(--ds-status-parked-border)]" : "border-[color:var(--ds-status-waiting-border)]",
      )}
    >
      <div
        className={cn(
          "flex items-start gap-[var(--ds-space-tight)] p-[var(--ds-space-snug)]",
          parked ? "bg-[var(--ds-status-parked-bg)]" : "bg-[var(--ds-status-waiting-bg)]",
        )}
      >
        <button
          type="button"
          onClick={onGo}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer flex-col gap-[var(--ds-space-tight)] p-[var(--ds-space-tight)] text-left",
            dsRadius.sm,
            dsFocus,
            dsMotion.fast,
            "active:translate-y-px hover:brightness-110",
          )}
        >
          <span className={cn(dsText.meta, "flex min-w-0 items-center gap-[var(--ds-space-tight)] font-semibold", dsText.flush, fg)}>
            <Icon aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
            <span className="min-w-0 truncate">{gate.title}</span>
          </span>
          <span className={cn(dsText.micro, "flex min-w-0 items-center gap-[var(--ds-space-base)]")}>
            <span className={cn("inline-flex min-w-0 items-center gap-[var(--ds-space-hair)] truncate font-semibold", fg)}>
              <CornerDownRight aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
              Go to the decision
            </span>
            <span className={cn(dsText.nums, "ml-auto shrink-0 text-[color:var(--ds-fg-muted)]")}>
              {`open ${gateAge(row, tick)}`}
            </span>
          </span>
        </button>
        <IconButton
          size="xs"
          label="Dismiss this reminder — the decision stays open"
          onClick={onDismiss}
          icon={<X aria-hidden className={dsIcon.sm} />}
        />
      </div>
    </FloatingSurface>
  );
}

function useSeekAnchor(active: boolean, block: ScrollLogicalPosition = "center") {
  const anchor = useRef<HTMLElement | null>(null);
  const [inView, setInView] = useState(false);
  const setNode = useCallback((node: HTMLElement | null) => {
    if (!node || !active) return;
    anchor.current = node;
    const observer = typeof IntersectionObserver === "undefined" ? undefined :
      new IntersectionObserver(entries => {
        if (anchor.current === node) setInView(entries.some(entry => entry.isIntersecting));
      }, { threshold: 0.3 });
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      anchor.current = null;
      setInView(false);
    };
  }, [active]);

  function seek() {
    const node = anchor.current;
    if (!node) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView({ block, behavior: reduced ? "auto" : "smooth" });
    node.focus({ preventScroll: true });
  }

  return { setNode, inView, seek };
}

function LogsTab({
  row,
  liveCount,
  onAction,
  onSelect,
  failure,
  failureOpen,
  onFailureOpen,
  failureRef,
  tick,
  decisionRef,
}: {
  row: DemoRow;
  liveCount: number;
  onAction: DemoActionHandler;
  onSelect: (id: string) => void;
  failure: DemoFailureRecord | null;
  failureOpen: boolean;
  onFailureOpen: (open: boolean) => void;
  failureRef?: (node: HTMLElement | null) => void;
  tick: number;
  decisionRef?: (node: HTMLElement | null) => void;
}) {
  const [query, setQuery] = useState("");
  const lines = useMemo<DemoLine[]>(
    () => (row.id === "pl-daniel" ? [...row.lines, ...LIVE_SEQUENCE.slice(0, liveCount)] : row.lines),
    [row, liveCount],
  );
  const failureLine = lines.findIndex((l) => l.card === "failure");
  const q = query.trim().toLowerCase();
  const matches = (line: DemoLine) =>
    q.length > 0 &&
    ((line.text ?? "").toLowerCase().includes(q) || (line.pills ?? []).some((p) => `${p.label} ${p.value}`.toLowerCase().includes(q)));
  const matchCount = q ? lines.filter(matches).length : 0;

  const groups: { step?: string; from: number; lines: DemoLine[] }[] = [];
  lines.forEach((line, i) => {
    const last = groups[groups.length - 1];
    if (last && (line.step ?? last.step) === last.step) last.lines.push(line);
    else groups.push({ step: line.step, from: i, lines: [line] });
  });

  return (
    <>
      <div className="pb-2 pt-1">
        {groups.map((group) => (
        <div key={group.from}>
          {group.step && (
            <div className="sticky top-[var(--ds-panel-head-h,0px)] flex items-center gap-2 bg-card px-3 pb-1 pt-2 text-[11px] font-semibold text-secondary-foreground">
              {group.step}
              <span aria-hidden className="h-px flex-1 bg-border/60" />
            </div>
          )}
          {group.lines.map((line, li) => {
          const i = group.from + li;
          const spec = LINE_ICON[line.kind];
          const Icon = spec.icon;
          const hit = matches(line);
          const dim = q.length > 0 && !hit;
          return (
            <div key={i}>
              <div className={cn("flex items-start gap-2 px-3 py-[3px] pl-5 text-[12px]", line.kind === "pause" && "bg-info/6", dim && "opacity-35")}>
                <span className="mt-0.5 shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">{line.ts}</span>
                <span className="mt-0.5 w-3.5 shrink-0 text-center">
                  <Icon aria-hidden className={cn("size-3", spec.cls)} />
                </span>
                <span className={cn("min-w-0 break-words", LINE_TONE[line.kind] ?? "text-secondary-foreground", hit && "rounded-sm bg-info/15")}>
                  {line.system && <SystemChip system={line.system} />}
                  {line.text}
                  {line.pills?.map((p, pi) => <Pill key={pi} {...p} />)}
                  {line.attempt && (
                    <span className="ml-1.5 rounded border border-warning/40 px-1 text-[9.5px] font-bold text-warning">attempt {line.attempt}</span>
                  )}
                  {line.duration && <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">{line.duration}</span>}
                </span>
              </div>
              {line.card === "gate" && <InlineDecision row={row} tick={tick} onAction={onAction} anchorRef={decisionRef} />}
              {line.card === "failure" &&
                (failure && i === failureLine ? (
                  <InlineFailureRecord
                    failure={failure}
                    open={failureOpen}
                    onOpen={onFailureOpen}
                    onOpenRow={onSelect}
                    anchorRef={failureRef}
                  />
                ) : (
                  <FailureCardView row={row} />
                ))}
            </div>
          );
        })}
        </div>
        ))}
        {failure && failureLine < 0 && (
          <InlineFailureRecord
            failure={failure}
            open={failureOpen}
            onOpen={onFailureOpen}
            onOpenRow={onSelect}
            anchorRef={failureRef}
          />
        )}
        {row.id === "pl-daniel" && (
          <div className="flex items-center gap-2 px-5 py-1 text-[10.5px] text-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-primary animate-pulse motion-reduce:animate-none" />
            live — streaming
          </div>
        )}
      </div>
      <div className="sticky bottom-0 mt-auto flex items-center gap-2 border-t border-border/60 bg-card px-3 py-1.5 text-[11.5px] text-muted-foreground">
        <label className="sr-only" htmlFor="demo-log-search">
          Search logs
        </label>
        <input
          id="demo-log-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search logs…"
          className="w-40 rounded-md border border-border bg-secondary/40 px-2 py-0.5 text-[11.5px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {q && (
          <span className="font-mono text-[10.5px] tabular-nums">
            {plural(matchCount, "match", "matches")}
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-1.5">
          <span aria-hidden className="h-[var(--ds-h-xs)] w-px shrink-0 bg-[var(--ds-border)]" />
          <RunProvenanceBar row={row} />
          <span aria-hidden className={cn("size-1.5 rounded-full", row.status === "running" ? "bg-success" : "bg-muted-foreground/40")} />
        </span>
      </div>
    </>
  );
}

const RECORD_STATE: Record<DemoRecord["state"], { label: string; cls: string }> = {
  ready: { label: "Ready", cls: "border-success/40 bg-success/12 text-success" },
  warn: { label: "Flagged", cls: "border-warning/45 bg-warning/12 text-warning" },
  blocked: { label: "Blocked", cls: "border-destructive/45 bg-destructive/12 text-destructive" },
};

const SOURCE_CHIP: Record<DemoRecordField["source"], { label: string; cls: string }> = {
  paper: { label: "paper", cls: "border-[color:var(--ds-border-loud)] text-[color:var(--ds-fg)]" },
  roster: { label: "roster", cls: "border-[color:var(--ds-border)] text-[color:var(--ds-fg-secondary)]" },
  ucpath: { label: "UCPath", cls: "border-[color:var(--ds-border)] text-[color:var(--ds-fg-muted)]" },
  operator: {
    label: "you",
    cls: "border-[color:var(--ds-status-waiting-border)] bg-[var(--ds-status-waiting-bg)] text-[color:var(--ds-status-waiting-fg)]",
  },
};

const CHECK_ICON: Record<DemoRecordCheck["state"], { icon: typeof Check; cls: string }> = {
  ok: { icon: Check, cls: "text-success" },
  warn: { icon: TriangleAlert, cls: "text-warning" },
  fail: { icon: X, cls: "text-destructive" },
};

function ReviewTab({
  row,
  tick,
  onAction,
  decisionRef,
}: {
  row: DemoRow;
  tick: number;
  onAction: DemoActionHandler;
  decisionRef?: (node: HTMLElement | null) => void;
}) {
  const records = useMemo(() => row.records ?? [], [row.records]);
  const [idx, setIdx] = useState(0);
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(new Set());
  const [approved, setApproved] = useState<ReadonlySet<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, string>>({});

  const corrections = useMemo<RecordCorrectionWire[]>(
    () => records.flatMap((r) => buildRecordCorrections(r.id, r.fields, edits, agoSeconds(-tick))),
    [records, edits, tick],
  );
  const correctionsFor = useCallback(
    (recordId: string) => corrections.filter((c) => c.recordId === recordId),
    [corrections],
  );
  const approveAction = useMemo<ActionDescriptorWire | undefined>(
    () => actionsAt(row.actions, "review").find((a) => a.resolution?.startsWith("approve:")),
    [row.actions],
  );

  if (records.length === 0) {
    return row.status === "failed" ? (
      <EmptyTab
        icon={TriangleAlert}
        text="Nothing to review — the extraction failed before it produced a single record, so there is no person and no page to look at. Re-upload a better scan."
      />
    ) : (
      <EmptyTab
        icon={ClipboardList}
        text="No records on this row. Only an OCR review row carries people to review — other rows show their decision in the banner above."
      />
    );
  }

  const rec = records[Math.min(idx, records.length - 1)];
  const approvable = records.filter((r) => r.state !== "blocked");
  const blocked = records.length - approvable.length;
  const readOnly = !row.reviewOf;
  const gaps = records.reduce((n, r) => n + r.checks.filter((c) => c.state !== "ok").length, 0);
  const nextFlagged = records.findIndex((r, i) => i > idx && r.state !== "ready");
  const mark = (set: ReadonlySet<string>, id: string) => new Set([...set, id]);
  const go = (n: number) => {
    setReviewed((s) => mark(s, rec.id));
    setIdx((c) => (c + n + records.length) % records.length);
  };

  const pageFacsimile = reviewPageFacsimile(rec);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      style={{ minHeight: "calc(100% - var(--ds-panel-head-h, 0px))" }}
    >
      <div
        ref={row.gate ? decisionRef : undefined}
        tabIndex={row.gate ? -1 : undefined}
        data-demo-decision={row.gate ? row.gate.kind : undefined}
        className={cn("flex flex-wrap items-center gap-2 border-b border-border/60 bg-secondary/20 px-3 py-1.5", dsFocus)}
      >
        <span aria-live="polite" className="font-mono text-[11px] tabular-nums text-foreground">
          {reviewed.size}/{records.length} reviewed
        </span>
        <span aria-hidden className="flex h-1 w-24 overflow-hidden rounded-full bg-secondary">
          <span className="bg-success/70" style={{ flexGrow: Math.max(reviewed.size, 0.001) }} />
          <span className="bg-border" style={{ flexGrow: Math.max(records.length - reviewed.size, 0.001) }} />
        </span>
        <span className="text-[11px] text-muted-foreground">
          {readOnly
            ? `${plural(gaps, "completeness gap")} across ${plural(records.length, "person", "people")}`
            : `${approved.size} approved · ${blocked > 0 ? `${blocked} blocked` : "none blocked"}`}
        </span>
        {corrections.length > 0 && (
          <Badge tone="warning" title={corrections.map((c) => `${c.field}: ${c.from} → ${c.to}`).join(" · ")}>
            {plural(corrections.length, "correction")}
          </Badge>
        )}
        {readOnly || !approveAction ? (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/40 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
            <Eye aria-hidden className="size-3" />
            Read-only report — nothing to approve
          </span>
        ) : (
          <button
            type="button"
            onClick={() =>
              onAction(row, {
                ...approveAction,
                payload: {
                  approved: String(approvable.length),
                  corrections: String(corrections.length),
                  correctionsJson: JSON.stringify(corrections),
                },
              })
            }
            disabled={reviewed.size < records.length}
            title={reviewed.size < records.length ? "Look at every person first" : approveAction.detail}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-success/50 bg-success/15 px-2.5 py-1 text-[11px] font-semibold text-success outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          >
            <CheckCircle2 aria-hidden className="size-3" />
            Approve {approvable.length} of {records.length}
            {corrections.length > 0 && ` with ${corrections.length} correction${corrections.length === 1 ? "" : "s"}`}
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 border-b border-border/60 px-2.5 py-1.5">
        <IconActionButton tone="muted" icon={<ChevronLeft aria-hidden className="size-3.5" />} label="Previous person" onClick={() => go(-1)} />
        <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
          {idx + 1} of {records.length}
        </span>
        <IconActionButton tone="muted" icon={<ChevronRight aria-hidden className="size-3.5" />} label="Next person" onClick={() => go(1)} />
        <span className="ml-1 min-w-0 truncate text-[13px] font-semibold text-foreground">{rec.name}</span>
        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">{rec.eid}</span>
        <span className={cn("shrink-0 rounded-md border px-1.5 py-px text-[10px] font-semibold", RECORD_STATE[rec.state].cls)}>
          {RECORD_STATE[rec.state].label}
        </span>
        {reviewed.has(rec.id) && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-success">
            <Check aria-hidden className="size-3" />
            reviewed
          </span>
        )}
        {nextFlagged >= 0 && (
          <button
            type="button"
            onClick={() => {
              setReviewed((s) => mark(s, rec.id));
              setIdx(nextFlagged);
            }}
            className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-warning/45 bg-warning/10 px-2 py-0.5 text-[10.5px] font-semibold text-warning outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Next flagged
            <ArrowRight aria-hidden className="size-3" />
          </button>
        )}
      </div>

      <div className="grid flex-1 grid-cols-1 gap-0 @min-[29rem]:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)] @min-[42.5rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-h-[var(--ds-h-review-page-min)] flex-col gap-1.5 border-b border-border/60 p-3 @min-[29rem]:min-h-0 @min-[29rem]:border-b-0 @min-[29rem]:border-r">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{rec.pageNote}</span>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md border border-border bg-secondary/30 p-[var(--ds-space-base)]">
            <div
              role="img"
              aria-label={`Page ${rec.page} — synthetic ${rec.pageNote.split("·").slice(1).join("·").trim()} facsimile for ${rec.name}`}
              style={{ aspectRatio: "var(--ds-aspect-page)" }}
              className="h-full max-h-full max-w-full overflow-hidden rounded-[var(--ds-radius-sm)] border border-border"
            >
              <PageFacsimile page={pageFacsimile} />
            </div>
          </div>
        </div>

        <div className="flex flex-col p-3">
          <span className="mb-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
            {readOnly ? "Read from this page — nothing here is editable" : "Extracted from this page — editable here, and only here"}
          </span>
          {rec.fields.map((f) => {
            const key = `${rec.id}:${f.label}`;
            const value = edits[key] ?? f.value;
            const corrected = value !== f.value;
            const source: DemoRecordField["source"] = corrected ? "operator" : f.source;
            const chip = SOURCE_CHIP[source];
            return (
              <div key={f.label} className="flex items-baseline gap-2 border-b border-border/40 py-[5px] text-[12px] last:border-b-0">
                <span className="flex w-20 shrink-0 items-center gap-1.5 text-muted-foreground">
                  <span className="min-w-0 truncate" title={f.label}>
                    {f.label}
                  </span>
                  {corrected && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />}
                </span>
                {f.editable && !readOnly ? (
                  <ValueField
                    ariaLabel={`${f.label} — correct against the page shown beside it${corrected ? `. Corrected by you; read from the page as ${f.value}` : ""}`}
                    title={value}
                    value={value}
                    dirty={corrected}
                    onChange={(next) => setEdits((prev) => ({ ...prev, [key]: next }))}
                    className="flex-1"
                  />
                ) : (
                  <LockedValue
                    value={f.value}
                    tone={f.warn ? "warning" : "default"}
                    reason={
                      readOnly
                        ? "A read-only report records what was read; there is nothing downstream for a correction to reach."
                        : "Looked up in a system of record — not read off this page, so there is nothing here to correct."
                    }
                    className="flex-1"
                  />
                )}
                <span
                  title={corrected ? `You typed this. The page was read as “${f.value}”.` : undefined}
                  className={cn("shrink-0 rounded border px-1 text-[9px] font-semibold uppercase", chip.cls)}
                >
                  {chip.label}
                </span>
                {(f.confidence !== undefined || corrected) && (
                  <span
                    title={corrected && f.confidence !== undefined ? `The machine read that value at ${f.confidence.toFixed(2)}; yours has no model confidence.` : undefined}
                    className={cn(
                      "w-8 shrink-0 text-right font-mono text-[10px] tabular-nums",
                      corrected
                        ? "text-muted-foreground"
                        : (f.confidence ?? 1) < 0.6
                          ? "text-warning"
                          : "text-muted-foreground",
                    )}
                  >
                    {corrected ? "—" : f.confidence?.toFixed(2)}
                  </span>
                )}
              </div>
            );
          })}
          {correctionsFor(rec.id).length > 0 && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-warning">
              {`${correctionsFor(rec.id).length} value${correctionsFor(rec.id).length === 1 ? "" : "s"} corrected by you. Approving files ${correctionsFor(rec.id).length === 1 ? "it" : "them"} as ${correctionsFor(rec.id).length === 1 ? "an operator correction" : "operator corrections"} in this run's evidence, beside what the page was read as.`}
            </p>
          )}
          {rec.fields.some((f) => f.warn) && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-warning">{rec.fields.find((f) => f.warn)?.warn}</p>
          )}

          <span className="mb-1 mt-3 text-[10px] uppercase tracking-wider text-muted-foreground">Checks</span>
          {rec.checks.map((c) => {
            const spec = CHECK_ICON[c.state];
            const Icon = spec.icon;
            return (
              <div key={c.label} className="flex items-center gap-2 py-[3px] text-[12px]">
                <Icon aria-hidden className={cn("size-3 shrink-0", spec.cls)} />
                <span className="w-28 shrink-0 text-muted-foreground">{c.label}</span>
                <span className={cn("min-w-0 flex-1 truncate", c.state === "ok" ? "text-secondary-foreground" : spec.cls)}>{c.value}</span>
                {readOnly && c.state !== "ok" && (
                  <button
                    type="button"
                    onClick={NOOP}
                    className="shrink-0 rounded border border-border bg-card px-1.5 py-px text-[10px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Re-check
                  </button>
                )}
              </div>
            );
          })}

          {rec.lookup && (
            <>
              <span className="mb-1 mt-3 text-[10px] uppercase tracking-wider text-muted-foreground">Delegated lookup (depth 2)</span>
              <div className="flex items-center gap-2 rounded-md border border-border/60 bg-secondary/25 px-2.5 py-1.5 text-[11.5px]">
                <GitBranch aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                <span className="shrink-0 text-muted-foreground">Person Lookup</span>
                <span className="min-w-0 flex-1 truncate text-secondary-foreground">{rec.lookup.note}</span>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{rec.lookup.trace}</span>
                <StatusBadge status={rec.lookup.status} />
              </div>
            </>
          )}

          {rec.note && (
            <p
              className={cn(
                "mt-2.5 rounded-md border px-2.5 py-1.5 text-[11px] leading-relaxed",
                rec.state === "blocked" ? "border-destructive/35 bg-destructive/6 text-destructive" : "border-warning/35 bg-warning/6 text-warning",
              )}
            >
              {rec.note}
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 border-t border-border/60 bg-secondary/20 px-3 py-2">
        {readOnly ? (
          <>
            <button
              type="button"
              onClick={() => go(1)}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-secondary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowRight aria-hidden className="size-3" />
              Next person
            </button>
          </>
        ) : (
          <>
        <button
          type="button"
          disabled={rec.state === "blocked"}
          onClick={() => {
            setApproved((s) => mark(s, rec.id));
            setReviewed((s) => mark(s, rec.id));
          }}
          aria-pressed={approved.has(rec.id)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40",
            approved.has(rec.id) ? "border-success/60 bg-success/20 text-success" : "border-success/45 bg-success/10 text-success",
          )}
        >
          {approved.has(rec.id) ? <CheckCircle2 aria-hidden className="size-3" /> : <Check aria-hidden className="size-3" />}
          {approved.has(rec.id) ? "Approved" : "Approve this person"}
        </button>
        <button
          type="button"
          onClick={() => go(1)}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Ban aria-hidden className="size-3" />
          Skip for now
        </button>
        {rec.state === "blocked" ? (
          <span className={cn(dsText.meta, "ml-auto text-[color:var(--ds-status-failed-fg)]")}>Excluded</span>
        ) : correctionsFor(rec.id).length > 0 ? (
          <span className={cn(dsText.meta, "ml-auto text-[color:var(--ds-status-waiting-fg)]")}>
            <span className={dsText.nums}>{correctionsFor(rec.id).length}</span>{" "}
            correction{correctionsFor(rec.id).length === 1 ? "" : "s"} of yours
          </span>
        ) : null}
          </>
        )}
      </div>
    </div>
  );
}

const PEOPLE_FILTERS = [
  { key: "attention", label: "Needs you" },
  { key: "all", label: "All" },
  { key: "done", label: "Finished" },
] as const;

function ExtractedPeoplePreview({ row, onOpenPanel }: { row: DemoRow; onOpenPanel: (workflow: string, id: string) => void }) {
  const reviewRow = row.reviewRunId ? DEMO_ROWS[row.reviewRunId] : undefined;
  const records = reviewRow?.records ?? [];
  if (records.length === 0) return <EmptyTab icon={Users} text="No people yet — this group has not fanned out." />;
  return (
    <div className="flex flex-col">
      <div className="sticky top-[var(--ds-panel-head-h,0px)] flex flex-wrap items-center gap-2 border-b border-border/60 bg-card px-3 py-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Users aria-hidden className="size-3 text-muted-foreground" />
          {plural(records.length, "person", "people")} extracted
        </span>
        {reviewRow && (
          <button
            type="button"
            onClick={() => onOpenPanel(reviewRow.wfLabel, reviewRow.id)}
            className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/45 bg-primary/12 px-2 py-0.5 text-[10.5px] font-semibold text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open review
            <ArrowRight aria-hidden className="size-3" />
          </button>
        )}
      </div>
      <div>
        {records.map((r) => (
          <div key={r.id} className="flex w-full items-center gap-2 border-b border-border/40 px-3 py-1.5">
            <FileText aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="w-40 shrink-0 truncate text-[12.5px] font-medium text-foreground">{r.name}</span>
            <span className="w-20 shrink-0 font-mono text-[10.5px] text-muted-foreground">{r.eid ?? "—"}</span>
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{r.note ?? r.pageNote}</span>
            <span className={cn("shrink-0 rounded-md border px-1.5 py-px text-[10px] font-semibold", RECORD_STATE[r.state].cls)}>
              {RECORD_STATE[r.state].label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function PeopleTab({
  row,
  onSelect,
  onOpenPanel,
  checkedIds,
}: {
  row: DemoRow;
  onSelect: (id: string) => void;
  onOpenPanel: (workflow: string, id: string) => void;
  checkedIds: ReadonlySet<string>;
}) {
  const startFilter = memberAttentionIds(row.id).length > 0 ? "attention" : "all";
  const [filter, setFilter] = useScopedState<(typeof PEOPLE_FILTERS)[number]["key"]>(startFilter, startFilter);
  const ordered = orderedMemberIds(row.id);
  if (ordered.length === 0) {
    return <ExtractedPeoplePreview row={row} onOpenPanel={onOpenPanel} />;
  }
  const attention = memberAttentionIds(row.id);
  const shown = ordered.filter((id) => {
    const m = DEMO_ROWS[id];
    if (filter === "all") return true;
    if (filter === "attention") return attention.includes(id) || m.containment === "rejected";
    return m.status === "verifiedDone";
  });
  const checkedCount = ordered.filter((id) => checkedIds.has(id)).length;
  const hasOutcomes = Boolean(row.workflow.memberOutcomes);

  return (
    <div className="@container flex flex-col">
      <div className={cn("sticky flex items-center gap-2 border-b border-border/60 bg-card px-3 py-1.5", "top-[var(--ds-panel-head-h,0px)]")}>
        <div className="inline-flex rounded-md border border-border bg-secondary/40 p-0.5">
          {PEOPLE_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "rounded px-2 py-0.5 text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                filter === f.key ? "bg-card font-semibold text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
              {f.key === "attention" && attention.length > 0 && (
                <span
                  aria-hidden
                  className="ml-[var(--ds-space-tight)] inline-block size-1.5 shrink-0 rounded-full bg-[var(--ds-status-waiting-mark)] align-middle"
                />
              )}
              {f.key === "attention" && attention.length > 0 && (
                <span className="sr-only">{`, ${attention.length} need you`}</span>
              )}
            </button>
          ))}
        </div>
        <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
          {checkedCount}/{ordered.length} checked by you
        </span>
        <button
          type="button"
          onClick={() => onSelect(attention[0] ?? ordered[0])}
          className="ml-auto inline-flex items-center gap-1 rounded-md border border-primary/45 bg-primary/12 px-2 py-0.5 text-[10.5px] font-semibold text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Review each person
          <ArrowRight aria-hidden className="size-3" />
        </button>
      </div>

      <div
        className={cn(
          "sticky flex items-center gap-2 border-b px-3 py-1",
          "top-[calc(var(--ds-panel-head-h,0px)+var(--ds-h-bar))]",
          "border-[color:var(--ds-border)] bg-[var(--ds-surface-2)]",
        )}
      >
        <span aria-hidden className="size-3.5 shrink-0" />
        <span className={cn(dsText.caps, "w-36 shrink-0 text-[color:var(--ds-fg-muted)]")}>Person</span>
        <span className={cn(dsText.caps, "w-20 shrink-0 text-[color:var(--ds-fg-muted)]")}>EID</span>
        {hasOutcomes && (
          <span className={cn(dsText.caps, "w-[var(--ds-w-member-detail)] shrink-0 text-[color:var(--ds-fg-muted)]")}>
            Outcome
          </span>
        )}
        <span className={cn(dsText.caps, "hidden min-w-0 flex-1 text-[color:var(--ds-fg-muted)] @min-[40rem]:block")}>
          Detail
        </span>
      </div>

      <div>
        {shown.map((id) => {
          const m = DEMO_ROWS[id];
          const rejected = m.containment === "rejected";
          const spec = MEMBER_ROW_ICON[m.status];
          const Icon = rejected ? CircleSlash : spec.icon;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelect(id)}
              title={m.memberFact ?? undefined}
              className="flex w-full items-center gap-2 border-b border-border/40 px-3 py-1.5 text-left outline-none hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon aria-hidden className={cn("size-3.5 shrink-0", rejected ? "text-muted-foreground" : spec.cls)} />
              <span className={cn("w-36 shrink-0 truncate text-[12.5px] font-medium text-foreground", rejected && "italic font-normal text-muted-foreground")}>
                {m.title}
              </span>
              <span className="w-20 shrink-0 font-mono text-[10.5px] text-muted-foreground">{m.eid ?? "—"}</span>
              {hasOutcomes &&
                (m.memberOutcomeSpec ? (
                  <MemberOutcomeWord outcome={m.memberOutcomeSpec} className="w-[var(--ds-w-member-detail)] shrink-0" />
                ) : (
                  <MemberOutcomePending className="w-[var(--ds-w-member-detail)] shrink-0" />
                ))}
              <span
                className={cn(
                  "hidden min-w-0 flex-1 truncate text-[11.5px] @min-[40rem]:block",
                  m.status === "failed" ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {m.memberFact ?? (hasOutcomes ? "—" : m.outcome.text)}
              </span>
              <span className="ml-auto flex shrink-0 items-center gap-2">
                {checkedIds.has(id) && <Check aria-hidden className="size-3 shrink-0 text-success" />}
                <StatusBadge status={m.status} label={rejected ? "Rejected" : undefined} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ReceiptTab({ row }: { row: DemoRow }) {
  const full = runReceiptFor(row);
  const staged = row.data.filter((d) => d.staged || d.unconfirmed);
  return (
    <div>
      {full ? (
        <>
          <ReceiptView receipt={full} row={row} />
          {staged.length > 0 && <StagedBlock points={staged} />}
        </>
      ) : (
        <ShortReceipt row={row} />
      )}
      <div className="border-t border-[color:var(--ds-border-subtle)] p-[var(--ds-space-cozy)]">
        <ReceiptCapturesSection key={row.id} row={row} />
      </div>
    </div>
  );
}

function StagedBlock({ points }: { points: DemoDataPoint[] }) {
  const unconfirmed = points.some((d) => d.unconfirmed);
  return (
    <div className="px-3 pb-3">
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {unconfirmed ? "Unconfirmed — resolve present or absent" : "Staged — goes live when the run continues"}
      </div>
      <div className={cn("rounded-lg border px-3 py-1.5", unconfirmed ? "border-log-violet/35 bg-log-violet/6" : "border-border bg-secondary/20")}>
        {points.map((d) => (
          <div key={d.field} className="flex items-center gap-2 py-[3px] text-[12px]">
            <ArrowUpFromLine aria-hidden className="size-3 text-[color:var(--ds-write-fg)]" />
            <span className="w-36 shrink-0 text-muted-foreground">{d.field}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground">{d.value}</span>
            <SystemChip system={d.system} />
          </div>
        ))}
      </div>
    </div>
  );
}

function ShortReceipt({ row }: { row: DemoRow }) {
  const r = row.receipt;
  const toneCls =
    r.tone === "success"
      ? "border-success/35 bg-success/5"
      : r.tone === "warning"
        ? "border-warning/35 bg-warning/5"
        : r.tone === "destructive"
          ? "border-destructive/35 bg-destructive/5"
          : "border-border bg-secondary/20";
  const headCls =
    r.tone === "success" ? "text-success" : r.tone === "warning" ? "text-warning" : r.tone === "destructive" ? "text-destructive" : "text-secondary-foreground";
  const staged = row.data.filter((d) => d.staged || d.unconfirmed);
  return (
    <div>
      <div className="flex flex-col gap-3 px-3 py-3">
        <div className={cn("rounded-lg border px-3 py-2.5", toneCls)}>
          <div className={cn("flex items-center gap-2 text-[12px] font-semibold", headCls)}>
            <ShieldCheck aria-hidden className="size-3.5" />
            {r.headline}
            {r.tone === "success" && (
              <span className="ml-auto rounded border border-success/40 px-1.5 text-[9.5px] font-semibold uppercase">verified</span>
            )}
          </div>
          {r.lines && (
            <div className={cn("mt-1.5 border-t pt-1.5", r.tone === "success" ? "border-success/20" : "border-border/50")}>
              {r.lines.map((l) => (
                <div key={l.label} className="flex items-center gap-2 py-[3px] text-[12px]">
                  <span className="w-36 shrink-0 text-muted-foreground">{l.label}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground">{l.value}</span>
                  {l.verified && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-success">
                      <Check aria-hidden className="size-3" />
                      read-back
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
          {r.members && (
            <div className={cn("mt-2 border-t pt-2", r.tone === "success" ? "border-success/20" : "border-border/50")}>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Per-person confirmations ({r.members.length})
              </div>
              {r.members.map((m) => (
                <div key={m.name} className="flex items-center gap-2 py-[2px] text-[12px]">
                  {m.failed ? (
                    <X aria-hidden className="size-3 shrink-0 text-destructive" />
                  ) : (
                    <Check aria-hidden className="size-3 shrink-0 text-success" />
                  )}
                  <span className="w-36 shrink-0 truncate text-muted-foreground">{m.name}</span>
                  <span className={cn("min-w-0 flex-1 truncate font-mono text-[11.5px]", m.failed ? "text-destructive" : "text-foreground")}>
                    {m.value}
                  </span>
                  {m.verified && <span className="shrink-0 text-[10px] font-semibold text-success">read-back</span>}
                </div>
              ))}
            </div>
          )}
          {r.note && <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">{r.note}</p>}
        </div>
      </div>
      {staged.length > 0 && <StagedBlock points={staged} />}
    </div>
  );
}

function EmptyTab({ icon: Icon, text }: { icon: typeof Camera; text: string }) {
  return (
    <div className="flex min-h-[14rem] flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <Icon aria-hidden className="size-5 text-muted-foreground/60" />
      <p className="max-w-[36ch] text-[11.5px] text-muted-foreground">{text}</p>
    </div>
  );
}

function ConveyorHeader({
  row,
  onSelect,
  checkedIds,
}: {
  row: DemoRow;
  onSelect: (id: string) => void;
  checkedIds: ReadonlySet<string>;
}) {
  const siblings = orderedMemberIds(row.parentId ?? "");
  const idx = siblings.indexOf(row.id);
  const attention = memberAttentionIds(row.parentId ?? "");
  const nextAttention = attention.find((id) => siblings.indexOf(id) > idx) ?? attention[0];
  const total = siblings.length;
  const checkedCount = siblings.filter((id) => checkedIds.has(id)).length;
  return (
    <>
      <div className="flex items-center gap-1.5 border-b border-border/60 px-2.5 py-2">
        <IconActionButton
          tone="muted"
          icon={<ChevronLeft aria-hidden className="size-3.5" />}
          label="Previous member"
          onClick={() => onSelect(siblings[(idx - 1 + total) % total])}
        />
        <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
          {idx + 1} of {total}
        </span>
        <IconActionButton
          tone="muted"
          icon={<ChevronRight aria-hidden className="size-3.5" />}
          label="Next member"
          onClick={() => onSelect(siblings[(idx + 1) % total])}
        />
        <span className="ml-1 min-w-0 truncate text-[13px] font-semibold text-foreground">{row.title}</span>
        <StatusBadge status={row.status} label={row.containment === "rejected" ? "Rejected" : undefined} />
        {nextAttention && nextAttention !== row.id && (
          <button
            type="button"
            onClick={() => onSelect(nextAttention)}
            title="Jump to the next member needing you — the n key does the same"
            className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-warning/45 bg-warning/10 px-2 py-0.5 text-[10.5px] font-semibold text-warning outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Next attention
            <kbd className="rounded border border-warning/45 px-1 font-mono text-[9px]">n</kbd>
            <ArrowRight aria-hidden className="size-3" />
          </button>
        )}
      </div>
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-1.5 text-[10.5px] text-muted-foreground">
        <span aria-hidden className="flex h-1 flex-1 overflow-hidden rounded-full bg-secondary">
          <span className="bg-success/70" style={{ flexGrow: Math.max(checkedCount, 1) }} />
          <span className="bg-border" style={{ flexGrow: Math.max(total - checkedCount, 1) }} />
        </span>
        <span className="shrink-0 font-mono tabular-nums">
          {checkedCount}/{total} checked
        </span>
      </div>
    </>
  );
}

function MemberSourceBlock({ row, onSelect }: { row: DemoRow; onSelect: (id: string) => void }) {
  const parent = row.parentId ? DEMO_ROWS[row.parentId] : undefined;
  if (!parent) return null;
  const reviewRow = parent.reviewRunId ? DEMO_ROWS[parent.reviewRunId] : undefined;
  const record = reviewRow?.records?.find((r) => r.id === row.recordId);
  return (
    <div className="flex items-center gap-2 border-b border-border/60 bg-secondary/15 px-3 py-1.5 text-[11px]">
      <FileText aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <button
        type="button"
        onClick={() => onSelect(parent.id)}
        className="min-w-0 truncate text-left text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        {parent.title}
      </button>
      {record && (
        <>
          <span aria-hidden className="text-muted-foreground/50">·</span>
          <span className="shrink-0 text-muted-foreground">{record.pageNote}</span>
          <button
            type="button"
            onClick={() => onSelect(reviewRow!.id)}
            className="ml-auto shrink-0 rounded-md border border-info/40 px-2 py-0.5 text-[10.5px] font-semibold text-info outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open this person&apos;s record
          </button>
        </>
      )}
    </div>
  );
}

const TAB_ICON: Record<DemoTab, typeof ScrollText> = {
  people: Users,
  review: ClipboardList,
  logs: ScrollText,
  receipt: Receipt,
};

const TAB_META: Record<DemoTab, { label: string; icon: typeof ScrollText }> = {
  people: { label: TAB_LABEL.people, icon: TAB_ICON.people },
  review: { label: TAB_LABEL.review, icon: TAB_ICON.review },
  logs: { label: TAB_LABEL.logs, icon: TAB_ICON.logs },
  receipt: { label: TAB_LABEL.receipt, icon: TAB_ICON.receipt },
};

const OUTCOME_TONE: Record<DemoRow["outcome"]["tone"], { bar: string; dot: string; btn: string }> = {
  warning: { bar: "border-warning/30 bg-warning/6 text-warning", dot: "bg-warning", btn: "border-warning/45 bg-warning/12 text-warning" },
  violet: { bar: "border-log-violet/30 bg-log-violet/6 text-log-violet", dot: "bg-log-violet", btn: "border-log-violet/45 bg-log-violet/12 text-log-violet" },
  info: { bar: "border-info/25 bg-info/5 text-info", dot: "bg-info", btn: "border-info/45 bg-info/12 text-info" },
  success: { bar: "border-success/25 bg-success/5 text-success", dot: "bg-success", btn: "border-success/45 bg-success/12 text-success" },
  destructive: { bar: "border-destructive/30 bg-destructive/6 text-destructive", dot: "bg-destructive", btn: "border-destructive/45 bg-destructive/12 text-destructive" },
  muted: { bar: "border-border bg-secondary/20 text-muted-foreground", dot: "bg-muted-foreground", btn: "border-border bg-card text-secondary-foreground" },
};

function PanelRegion({
  row,
  tick,
  onOpenPanel,
  onAction,
  children,
}: {
  row: DemoRow;
  tick: number;
  onOpenPanel: (workflow: string, id: string) => void;
  onAction: DemoActionHandler;
  children: ReactNode;
}) {
  const { collapsed, setOpen: setRailOpen, dataExpanded, setDataExpanded } = useContextRail();
  const hasShape = row.steps.length > 0 || Boolean(sharedMemberPipeline(row));

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col gap-[var(--ds-space-cozy)] overflow-y-auto",
        "min-[1280px]:grid min-[1280px]:h-full min-[1280px]:overflow-hidden",
        "min-[1280px]:grid-rows-[auto_minmax(0,1fr)]",
        collapsed
          ? "min-[1280px]:grid-cols-[minmax(0,1fr)_var(--ds-w-context-spine)]"
          :
            dataExpanded
            ? "min-[1280px]:grid-cols-[minmax(0,1fr)_var(--ds-w-context-rail-wide)]"
            : "min-[1280px]:grid-cols-[minmax(0,1fr)_var(--ds-w-context-rail)]",
      )}
    >
      {hasShape && (
        <section
          aria-label="Run shape"
          className={cn(
            "min-w-0 shrink-0 border",
            "border-[color:var(--ds-border)] bg-[var(--ds-surface-1)]",
            dsRadius.lg,
            "min-[1280px]:col-span-2 min-[1280px]:row-start-1",
            "min-[1480px]:col-span-1 min-[1480px]:col-start-1",
          )}
        >
          <Timeline row={row} tick={tick} />
          <SharedPipelineStrip row={row} />
        </section>
      )}

      <section
        aria-label="Run detail"
        className={cn(
          "@container relative flex min-h-[24rem] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card",
          "min-[1280px]:col-start-1 min-[1280px]:row-start-2 min-[1280px]:min-h-0",
        )}
      >
        {children}
      </section>

      {collapsed ? (
        <ContextRailSpine
          row={row}
          onOpen={() => setRailOpen(true)}
          className={cn(
            "min-[1280px]:col-start-2 min-[1280px]:row-start-2",
            "min-[1480px]:row-start-1 min-[1480px]:row-span-2",
          )}
        />
      ) : (
        <ContextRail
          row={row}
          tick={tick}
          onOpenPanel={onOpenPanel}
          onAction={onAction}
          onClose={() => setRailOpen(false)}
          dataExpanded={dataExpanded}
          onDataExpandedChange={setDataExpanded}
          className={cn(
            "shrink-0",
            "min-[1280px]:col-start-2 min-[1280px]:row-start-2 min-[1280px]:shrink",
            "min-[1480px]:row-start-1 min-[1480px]:row-span-2",
          )}
        />
      )}
    </div>
  );
}

export function DemoLogPanel({ row, tab, onTab, onSelect, onOpenPanel, checkedIds, onToggleChecked, onAction, tick, liveCount }: DemoLogPanelProps) {
  const [parkPending, setParkPending] = useScopedState<ParkResolveState | null>(row.id, null);
  const [settling, setSettling] = useScopedState<DemoCommandSettling | null>(row.id, null);
  const [failureOpen, setFailureOpen] = useScopedState(row.id, false);

  const failure = failureRecordFor(row);

  const available = tabsFor(row);
  const fallback = defaultTabFor(row);
  const effectiveTab = tab && available.includes(tab) ? tab : fallback;

  const decisionTab: DemoTab = panelKindOf(row) === "review" ? "review" : "logs";
  const { setNode: setDecisionNode, inView: decisionInView, seek: seekDecision } = useSeekAnchor(Boolean(row.gate));
  const [noticeDismissed, setNoticeDismissed] = useScopedState(JSON.stringify([row.id, effectiveTab]), false);
  const goToDecision = () => {
    if (effectiveTab !== decisionTab) flushSync(() => onTab(decisionTab));
    seekDecision();
  };
  const noticeShown = Boolean(row.gate) && !noticeDismissed && !decisionInView;

  const { setNode: setFailureNode, seek: seekFailure } = useSeekAnchor(Boolean(failure), "nearest");
  const goToFailure = () => {
    flushSync(() => {
      if (effectiveTab !== "logs") onTab("logs");
      setFailureOpen(true);
    });
    seekFailure();
  };

  const handleAction: DemoActionHandler = (target, action) => {
    if (action.kind === "command" && isParkResolution(action)) {
      setParkPending({ row: target, action });
      return;
    }
    if (action.kind === "navigation" && action.key === "open-failure" && failure) {
      goToFailure();
      return;
    }
    if (action.kind === "navigation" && (action.key === "open-gate" || action.key === "open-park") && row.gate) {
      goToDecision();
      return;
    }
    return onAction(target, action);
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const head = headRef.current;
    const scroller = scrollRef.current;
    if (!head || !scroller) return;
    const publish = () => scroller.style.setProperty("--ds-panel-head-h", `${Math.round(head.getBoundingClientRect().height)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(head);
    return () => observer.disconnect();
  }, [row.id, effectiveTab]);

  const panel = panelKindSpec(row);
  const variant = rowVariantSpec(row);
  const isMember = row.rowType === "member";
  const status = effectiveStatus(row);
  const tone = OUTCOME_TONE[row.outcome.tone];
  const attentionMember = isMember && (status === "failed" || status === "waiting" || status === "doneWarnings");

  return (
    <PanelRegion row={row} tick={tick} onOpenPanel={onOpenPanel} onAction={handleAction}>
      <div
        ref={scrollRef}
        className="scroll-pt-[var(--ds-panel-head-h,0px)] flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto"
      >
      <div ref={headRef} className={cn("sticky top-0 shrink-0 bg-card", dsLayer.sticky)}>
      {isMember ? (
        <>
          <ConveyorHeader row={row} onSelect={onSelect} checkedIds={checkedIds} />
          <MemberSourceBlock row={row} onSelect={onSelect} />
        </>
      ) : (
        <div
          className={cn(
            "flex flex-wrap items-center border-b",
            dsBorder.subtle,
            "gap-x-[var(--ds-space-base)] gap-y-[var(--ds-space-tight)] px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]",
          )}
        >
          <span className={cn(dsText.title, dsText.flush, "min-w-0 max-w-full break-words font-semibold text-[color:var(--ds-fg)]")}>
            {row.title}
          </span>
          <span className="ml-auto flex min-w-0 max-w-full items-center gap-[var(--ds-space-base)]">
            <PanelKindInfo row={row} variantName={variant.name} panelName={panel.name} />
            <span className={cn(dsText.meta, dsText.nums, "min-w-0 break-all text-[color:var(--ds-fg-muted)]")}>{row.trace}</span>
          </span>
        </div>
      )}

      <div
        className={cn(
          "flex flex-wrap items-center border-b",
          "gap-x-[var(--ds-space-base)] gap-y-[var(--ds-space-tight)] px-[var(--ds-space-cozy)] py-[var(--ds-space-snug)]",
          tone.bar,
        )}
      >
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} />
        <span className={cn(dsText.body, "min-w-0 max-w-full flex-1")}>{row.outcome.text}</span>
        <span className="ml-auto flex min-w-max items-center gap-[var(--ds-space-base)]">
          {gateAge(row, tick) && (
            <span className={cn(dsText.meta, dsText.nums, "shrink-0 tabular-nums opacity-80")}>
              {gateAge(row, tick)}
            </span>
          )}
          <OutcomeActionButton
            row={row}
            onAction={handleAction}
            omitKeys={PANEL_OMITS_OUTCOME_ACTIONS}
          />
        </span>
      </div>

      {settling && (
        <div className="border-b border-border/60 px-3 py-2">
          <SettlingPanel settling={settling} tick={tick} />
        </div>
      )}

      <div
        role="tablist"
        aria-label="Run detail sections"
        className={cn(
          "flex shrink-0 items-center border-b",
          dsSize.hBar,
          dsBorder.base,
          "gap-[var(--ds-space-tight)] px-[var(--ds-space-base)]",
        )}
      >
        {available.map((key, i) => {
          const active = effectiveTab === key;
          const meta = TAB_META[key];
          const Icon = meta.icon;
          const dot = (key === "review" && Boolean(row.records)) || (key === "people" && memberAttentionIds(row.id).length > 0);
          return (
            <Tooltip key={key} content={`${meta.label} — press ${i + 1}`} side="top">
            <button
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTab(key)}
              className={cn(
                "relative -mb-px inline-flex cursor-pointer items-center border-b-2 border-transparent",
                "h-[var(--ds-h-bar)] gap-[var(--ds-space-snug)] px-[var(--ds-space-base)]",
                dsText.ui,
                dsFocus,
                dsMotion.base,
                active
                  ? "border-b-[color:var(--ds-accent)] font-semibold text-[color:var(--ds-fg)]"
                  : "text-[color:var(--ds-fg-muted)] hover:text-[color:var(--ds-fg)]",
              )}
            >
              <Icon aria-hidden className={cn(dsIcon.sm, "shrink-0")} />
              {meta.label}
              {dot && (
                <span
                  aria-hidden
                  className="absolute right-[var(--ds-space-hair)] top-[var(--ds-space-snug)] size-1.5 rounded-full bg-[var(--ds-status-waiting-fg)]"
                />
              )}
            </button>
            </Tooltip>
          );
        })}
      </div>
      </div>

      {effectiveTab === "logs" && (
        <LogsTab key={row.id}
          row={row}
          liveCount={liveCount}
          onAction={handleAction}
          onSelect={onSelect}
          failure={failure}
          failureOpen={failureOpen}
          onFailureOpen={setFailureOpen}
          failureRef={setFailureNode}
          tick={tick}
          decisionRef={setDecisionNode}
        />
      )}
      {effectiveTab === "review" && (
        <ReviewTab key={row.id} row={row} tick={tick} onAction={handleAction} decisionRef={setDecisionNode} />
      )}
      {effectiveTab === "people" && <PeopleTab key={row.id} row={row} onSelect={onSelect} onOpenPanel={onOpenPanel} checkedIds={checkedIds} />}
      {effectiveTab === "receipt" && <ReceiptTab row={row} />}

      {isMember && row.containment !== "rejected" && (
        <div
          className={cn(
            "sticky bottom-0 mt-auto flex items-center border-t bg-[var(--ds-recess-bg)]",
            dsBorder.subtle,
            "gap-[var(--ds-space-snug)] px-[var(--ds-space-cozy)] py-[var(--ds-space-base)]",
          )}
        >
          {(status === "failed" || status === "doneWarnings") && (
            <Button size="sm" variant="secondary" onClick={NOOP} icon={<RotateCcw aria-hidden className={dsIcon.sm} />}>
              Retry
            </Button>
          )}
          <Button
            size="sm"
            variant={checkedIds.has(row.id) ? "primary" : "secondary"}
            onClick={() => onToggleChecked(row.id)}
            aria-pressed={checkedIds.has(row.id)}
            icon={
              checkedIds.has(row.id) ? (
                <CheckCircle2 aria-hidden className={dsIcon.sm} />
              ) : (
                <Check aria-hidden className={cn(dsIcon.sm, "text-[color:var(--ds-success-fg)]")} />
              )
            }
          >
            {checkedIds.has(row.id) ? "Checked" : "Mark checked"}
          </Button>
          {attentionMember && (
            <Button size="sm" variant="outline" onClick={NOOP} icon={<Ban aria-hidden className={dsIcon.sm} />}>
              Skip
            </Button>
          )}
          <span className={cn(dsText.meta, "ml-auto inline-flex items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-fg-muted)]")}>
            <Kbd>c</Kbd> checks · <Kbd>n</Kbd> next attention
          </span>
        </div>
      )}
      </div>

      {noticeShown && (
        <DecisionNotice row={row} tick={tick} onGo={goToDecision} onDismiss={() => setNoticeDismissed(true)} />
      )}

      <ParkResolveDialog key={JSON.stringify([parkPending?.row.id, parkPending?.action.command])}
        pending={parkPending}
        onClose={() => setParkPending(null)}
        onAction={onAction}
        onSettling={setSettling}
        tick={tick}
      />
    </PanelRegion>
  );
}

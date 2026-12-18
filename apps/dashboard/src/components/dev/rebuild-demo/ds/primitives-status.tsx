import type { ComponentType, SVGProps } from "react";
import {
  Ban,
  CheckCircle2,
  CircleAlert,
  Clock,
  Loader2,
  PauseCircle,
  TriangleAlert,
  UserRoundSearch,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { dsClip, dsIcon, dsRadius, dsText } from "./tokens";

export type DsStatus =
  | "queued"
  | "running"
  | "waiting"
  | "parked"
  | "verifiedDone"
  | "doneWarnings"
  | "failed"
  | "cancelled";

export type DsStatusTier = "solid" | "dashed" | "tinted" | "outline" | "ghost";

export interface DsStatusSpec {
  label: string;
  tier: DsStatusTier;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  chip: string;
  text: string;
  iconTone: string;
  soloTone: string;
  dot: string;
  dotBorder: string;
  labelDecoration?: string;
  spin?: boolean;
  pillHideIcon?: boolean;
  meaning: string;
}

export const DS_STATUS: Record<DsStatus, DsStatusSpec> = {
  waiting: {
    label: "Review",
    tier: "solid",
    icon: UserRoundSearch,
    chip: "bg-[var(--ds-info-solid-bg)] border-transparent",
    text: "text-[color:var(--ds-info-solid-fg)] font-semibold",
    pillHideIcon: true,
    iconTone: "text-[color:var(--ds-info-solid-fg)]",
    soloTone: "text-[color:var(--ds-info-fg)]",
    dot: "bg-[var(--ds-info-solid-bg)]",
    dotBorder: "border-[color:var(--ds-info-solid-bg)]",
    meaning:
      "Stopped at a gate for a decision. Nothing is written until you answer. Open Review to act.",
  },
  failed: {
    label: "Failed",
    tier: "solid",
    icon: TriangleAlert,
    chip: "bg-[var(--ds-status-failed-solid-bg)] border-transparent",
    text: "text-[color:var(--ds-status-failed-solid-fg)] font-semibold",
    iconTone: "text-[color:var(--ds-status-failed-solid-fg)]",
    soloTone: "text-[color:var(--ds-status-failed-fg)]",
    dot: "bg-[var(--ds-status-failed-mark)]",
    dotBorder: "border-[color:var(--ds-status-failed-mark)]",
    meaning: "Stopped on an error. Retry replays the same input.",
  },
  parked: {
    label: "Write parked",
    tier: "dashed",
    icon: PauseCircle,
    chip:
      "bg-[var(--ds-status-parked-bg)] border-[color:var(--ds-status-parked-border)] ds-dashed",
    text: "text-[color:var(--ds-status-parked-fg)] font-medium",
    iconTone: "text-[color:var(--ds-status-parked-fg)]",
    soloTone: "text-[color:var(--ds-status-parked-fg)]",
    dot: "bg-[var(--ds-status-parked-mark)]",
    dotBorder: "border-[color:var(--ds-status-parked-mark)]",
    meaning:
      "A write may or may not have landed. Never auto-retried — you resolve present or absent.",
  },
  doneWarnings: {
    label: "Done",
    tier: "tinted",
    icon: CircleAlert,
    chip:
      "bg-[var(--ds-status-done-warnings-bg)] border-[color:var(--ds-status-done-warnings-border)]",
    text: "text-[color:var(--ds-fg-secondary)]",
    pillHideIcon: true,
    iconTone: "text-[color:var(--ds-status-done-warnings-fg)]",
    soloTone: "text-[color:var(--ds-status-done-warnings-fg)]",
    dot: "bg-[var(--ds-status-done-warnings-mark)]",
    dotBorder: "border-[color:var(--ds-status-done-warnings-mark)]",
    meaning:
      "Finished, but something needs your eyes — a fallback, a gap, a rejected page. The △ count beside the pill names how many.",
  },
  running: {
    label: "Running",
    tier: "tinted",
    icon: Loader2,
    chip:
      "bg-[var(--ds-status-running-bg)] border-[color:var(--ds-status-running-border)]",
    text: "text-[color:var(--ds-status-running-fg)]",
    iconTone: "text-[color:var(--ds-status-running-fg)]",
    soloTone: "text-[color:var(--ds-status-running-fg)]",
    dot: "bg-[var(--ds-status-running-mark)]",
    dotBorder: "border-[color:var(--ds-status-running-mark)]",
    spin: true,
    meaning: "A worker owns it right now. Only cancel is offered.",
  },
  queued: {
    label: "Queued",
    tier: "outline",
    icon: Clock,
    chip: "bg-transparent border-[color:var(--ds-status-queued-border)]",
    text: "text-[color:var(--ds-status-queued-fg)]",
    iconTone: "text-[color:var(--ds-status-queued-fg)]",
    soloTone: "text-[color:var(--ds-status-queued-fg)]",
    dot: "bg-[var(--ds-status-queued-mark)]",
    dotBorder: "border-[color:var(--ds-status-queued-mark)]",
    meaning: "Accepted, nothing has run. Can be bumped or cancelled.",
  },
  cancelled: {
    label: "Cancelled",
    tier: "solid",
    icon: Ban,
    chip: "bg-[var(--ds-status-cancelled-solid-bg)] border-transparent",
    text: "text-[color:var(--ds-status-cancelled-solid-fg)] font-semibold",
    pillHideIcon: true,
    iconTone: "text-[color:var(--ds-status-cancelled-solid-fg)]",
    soloTone: "text-[color:var(--ds-status-cancelled-fg)]",
    dot: "bg-[var(--ds-status-cancelled-mark)]",
    dotBorder: "border-[color:var(--ds-status-cancelled-mark)]",
    meaning: "You stopped it. Not an alert — a deliberate act.",
  },
  verifiedDone: {
    label: "Done",
    tier: "solid",
    icon: CheckCircle2,
    chip: "bg-[var(--ds-status-verified-done-solid-bg)] border-transparent",
    text: "text-[color:var(--ds-status-verified-done-solid-fg)] font-semibold",
    pillHideIcon: true,
    iconTone: "text-[color:var(--ds-status-verified-done-solid-fg)]",
    soloTone: "text-[color:var(--ds-status-verified-done-fg)]",
    dot: "bg-[var(--ds-status-verified-done-mark)]",
    dotBorder: "border-[color:var(--ds-status-verified-done-mark)]",
    meaning:
      "Finished AND read back from the system. The receipt carries the proof.",
  },
};

export const DS_STATUS_ORDER: DsStatus[] = [
  "waiting",
  "failed",
  "parked",
  "doneWarnings",
  "running",
  "queued",
  "cancelled",
  "verifiedDone",
];

export const DS_ATTENTION_STATUSES: DsStatus[] = ["waiting", "failed"];

export function dsStatusText(status: DsStatus, age?: string): string {
  const base = DS_STATUS[status].label;
  return age ? `${base} · ${age}` : base;
}

export type DsStatusPillSize = "sm" | "md";

const PILL_SIZE: Record<DsStatusPillSize, string> = {
  sm: "h-[var(--ds-h-xs)] px-[var(--ds-space-snug)] gap-[var(--ds-space-tight)]",
  md: "h-[var(--ds-h-sm)] px-[var(--ds-space-base)] gap-[var(--ds-space-snug)]",
};

export function StatusPill({
  status,
  age,
  size = "md",
  hideIcon,
  label,
  className,
}: {
  status: DsStatus;
  age?: string;
  size?: DsStatusPillSize;
  hideIcon?: boolean;
  label?: string;
  className?: string;
}) {
  const spec = DS_STATUS[status];
  const Icon = spec.icon;
  return (
    <span
      title={spec.meaning}
      className={cn(
        "inline-flex w-fit shrink-0 items-center border",
        dsClip.token,
        dsRadius.sm,
        dsText.meta,
        dsText.flush,
        PILL_SIZE[size],
        spec.chip,
        spec.text,
        className,
      )}
    >
      {!hideIcon && !spec.pillHideIcon && (
        <Icon
          aria-hidden
          className={cn(
            dsIcon.sm,
            "shrink-0",
            spec.iconTone,
            spec.spin && "animate-spin motion-reduce:animate-none",
          )}
        />
      )}
      <span className={cn(dsClip.text, label === undefined && spec.labelDecoration)}>
        {label ?? spec.label}
      </span>
      {age &&
        status !== "verifiedDone" &&
        status !== "doneWarnings" &&
        status !== "waiting" &&
        status !== "parked" && (
        <span className={cn(dsText.nums, "shrink-0 opacity-80")} aria-label={`for ${age}`}>
          · {age}
        </span>
      )}
    </span>
  );
}

export function StatusDot({
  status,
  className,
}: {
  status: DsStatus;
  className?: string;
}) {
  const spec = DS_STATUS[status];
  const shape =
    spec.tier === "solid"
      ? cn("size-2", spec.dot)
      : spec.tier === "ghost"
        ? cn("size-1.5 border bg-transparent opacity-70", spec.dotBorder)
        : cn("size-1.5 border-2 bg-transparent", spec.dotBorder);
  return (
    <span
      role="img"
      aria-label={spec.label}
      title={spec.label}
      className={cn("inline-block shrink-0 rounded-full", shape, className)}
    />
  );
}

export function StatusIcon({
  status,
  className,
}: {
  status: DsStatus;
  className?: string;
}) {
  const spec = DS_STATUS[status];
  const Icon = spec.icon;
  return (
    <Icon
      aria-hidden
      className={cn(
        dsIcon.md,
        "shrink-0",
        spec.soloTone,
        spec.spin && "animate-spin motion-reduce:animate-none",
        className,
      )}
    />
  );
}

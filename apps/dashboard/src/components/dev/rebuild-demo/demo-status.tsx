import type { ComponentType, SVGProps } from "react";
import { cn } from "@/lib/utils";
import { DS_STATUS, StatusPill, dsStatusText, dsText, type DsStatus } from "./demo-ui";
import type { MemberOutcomeSpec } from "./demo-wire";

export type ProposedStatus = DsStatus;

interface ProposedStatusSpec {
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  soloTone: string;
  iconClass: string;
  meaning: string;
}

export const PROPOSED_STATUS: Record<ProposedStatus, ProposedStatusSpec> = Object.fromEntries(
  (Object.keys(DS_STATUS) as ProposedStatus[]).map((status) => {
    const spec = DS_STATUS[status];
    return [
      status,
      {
        label: spec.label,
        icon: spec.icon,
        soloTone: spec.soloTone,
        iconClass: cn(spec.soloTone, spec.spin && "animate-spin motion-reduce:animate-none"),
        meaning: spec.meaning,
      },
    ];
  }),
) as Record<ProposedStatus, ProposedStatusSpec>;

export function statusText(status: ProposedStatus, age?: string): string {
  return dsStatusText(status, age);
}

export function StatusBadge({
  status,
  label,
  age,
  hideIcon,
}: {
  status: ProposedStatus;
  label?: string;
  age?: string;
  hideIcon?: boolean;
}) {
  return <StatusPill status={status} label={label} age={age} size="sm" hideIcon={hideIcon} />;
}

const MEMBER_OUTCOME_TONE: Record<MemberOutcomeSpec["tone"], string> = {
  danger: "font-medium text-[color:var(--ds-status-failed-fg)]",
  warn: "font-medium text-[color:var(--ds-status-waiting-fg)]",
  neutral: "text-[color:var(--ds-fg-secondary)]",
  quiet: "text-[color:var(--ds-fg-muted)]",
};

export function MemberOutcomeWord({
  outcome,
  className,
}: {
  outcome: MemberOutcomeSpec;
  className?: string;
}) {
  return (
    <span title={outcome.meaning} className={cn(dsText.meta, "min-w-0 truncate", MEMBER_OUTCOME_TONE[outcome.tone], className)}>
      {outcome.label}
    </span>
  );
}

export function MemberOutcomePending({ className }: { className?: string }) {
  return <span className={cn(dsText.meta, dsText.nums, "text-[color:var(--ds-fg-faint)]", className)}>—</span>;
}

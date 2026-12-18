import { AlertTriangle, Ban, CheckCircle2, Clock, Loader2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface StatusCountValues {
  done: number;
  running: number;
  queued: number;
  failed: number;
  cancelled?: number;
}

interface CountSpec {
  key: keyof StatusCountValues;
  label: string;
  icon: LucideIcon;
  tone: string;
  spin?: boolean;
}

const COUNT_SPECS: CountSpec[] = [
  { key: "done", label: "done", icon: CheckCircle2, tone: "text-success" },
  { key: "running", label: "running", icon: Loader2, tone: "text-primary", spin: true },
  { key: "queued", label: "queued", icon: Clock, tone: "text-warning" },
  { key: "failed", label: "failed", icon: AlertTriangle, tone: "text-destructive" },
  { key: "cancelled", label: "cancelled", icon: Ban, tone: "text-warning" },
];

function StatusCount({ spec, n }: { spec: CountSpec; n: number }) {
  const Icon = spec.icon;
  return (
    <span
      aria-label={`${n} ${spec.label}`}
      className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums", spec.tone)}
    >
      <Icon
        aria-hidden
        className={cn("size-3", spec.spin && n > 0 && "animate-spin motion-reduce:animate-none")}
      />
      {n}
    </span>
  );
}

export function StatusCounts({
  counts,
  includeZeros = true,
}: {
  counts: StatusCountValues;
  includeZeros?: boolean;
}) {
  return (
    <>
      {COUNT_SPECS.map((spec) => {
        const n = counts[spec.key] ?? 0;
        if (spec.key === "failed" || spec.key === "cancelled" ? n <= 0 : !includeZeros && n <= 0) return null;
        return <StatusCount key={spec.key} spec={spec} n={n} />;
      })}
    </>
  );
}

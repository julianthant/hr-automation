import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  type LucideIcon,
} from "lucide-react";

export type StatusKey = "running" | "done" | "failed" | "pending" | "skipped" | "not found";

interface StatusBearer {
  status: string;
  step?: string | null;
}

export function statusKeyForEntry(entry: StatusBearer): string {
  if (entry.status === "failed" && (entry.step === "cancelled" || entry.step === "discarded")) {
    return "cancelled";
  }
  return entry.status;
}

const STATUS_ICON: Record<string, { Icon: LucideIcon; spin?: boolean }> = {
  running: { Icon: Loader2, spin: true },
  done: { Icon: CheckCircle2 },
  failed: { Icon: AlertTriangle },
  cancelled: { Icon: Clock },
  pending: { Icon: Clock },
  skipped: { Icon: Clock },
};

export interface MemberStatusSpec {
  Icon: LucideIcon;
  label: string;
  tone: string;
  spin?: boolean;
}

const MEMBER_STATUS_LABEL_TONE: Record<string, { label: string; tone: string }> = {
  done: { label: "done", tone: "text-success" },
  running: { label: "running", tone: "text-primary" },
  pending: { label: "queued", tone: "text-warning" },
  skipped: { label: "queued", tone: "text-warning" },
  failed: { label: "failed", tone: "text-destructive" },
  cancelled: { label: "cancelled", tone: "text-warning" },
};

export function memberStatusSpec(member: StatusBearer): MemberStatusSpec {
  const key = statusKeyForEntry(member);
  const labelTone = MEMBER_STATUS_LABEL_TONE[key] ?? MEMBER_STATUS_LABEL_TONE.pending;
  const icon = STATUS_ICON[key] ?? STATUS_ICON.pending;
  return {
    Icon: icon.Icon,
    label: labelTone.label,
    tone: labelTone.tone,
    ...(icon.spin ? { spin: true } : {}),
  };
}

export function statusBadgeClass(status: string): string {
  switch (status) {
    case "running":
      return "bg-primary/15 text-primary";
    case "done":
      return "bg-[#4ade80]/12 text-[#4ade80]";
    case "failed":
      return "bg-destructive/12 text-destructive";
    case "pending":
      return "bg-[#fbbf24]/12 text-[#fbbf24]";
    case "skipped":
      return "bg-secondary text-muted-foreground";
    case "not found":
    case "Not found":
      return "bg-secondary/90 text-muted-foreground";
    default:
      return "";
  }
}

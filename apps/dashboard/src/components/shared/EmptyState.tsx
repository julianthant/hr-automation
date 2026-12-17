import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  /** Optional call-to-action rendered under the description (e.g. a Run button). */
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center gap-3 text-center p-8", className)}>
      <Icon className="size-6 text-ui-muted" />
      <div className="text-sm font-medium text-ui-secondary">{title}</div>
      {description && <div className="text-sm text-ui-muted">{description}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

import { RotateCcw } from "lucide-react";
import { useRunLauncher } from "../run-modal/run-launch-context";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { IconActionButton } from "@/components/shared/IconActionButton";
import type { WorkflowActionDescriptor } from "@hr-automation/domain/workflow-runtime/types";
import { findEnabledAction } from "@/lib/workflow-action-utils";

interface RetryButtonProps {
  workflow: string;
  id: string;
  /** When set, targets this run for SQLite-backed daemon retries. */
  runId?: string;
  /** Tracker date selected in the dashboard. */
  date?: string;
  /** Projection action descriptors — when set, retry renders only when enabled. */
  actions?: WorkflowActionDescriptor[];
  size?: "sm" | "md";
  className?: string;
}

export function RetryButton({
  workflow,
  id,
  runId,
  actions,
  size = "sm",
  className,
}: RetryButtonProps) {
  const open = useRunLauncher();
  const action = findEnabledAction(actions, "retry");
  const target = action?.targets[0];
  const exactRunId = target?.runId ?? runId;
  if ((actions && !action) || !exactRunId) return null;
  const onClick = (event: React.MouseEvent) => {
    event.stopPropagation();
    const name = target?.workflowId ?? workflow;
    open({ workflow: name, source: { workflow: name, id: target?.id ?? id, runId: exactRunId } });
  };
  const iconClass = "h-3.5 w-3.5";

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <IconActionButton
          size={size}
          tone={size === "md" ? "destructive" : "muted"}
          label="Rerun"
          pending={false}
          onClick={onClick}
          icon={<RotateCcw className={iconClass} />}
          spinnerClassName={size === "md" ? undefined : "text-primary"}
          className={cn(
            size === "md"
              ? cn(
                "rounded-lg bg-destructive/10 text-destructive border border-destructive/40",
                "hover:bg-destructive/20 hover:border-destructive/60",
                "focus-visible:ring-destructive",
              )
              : cn(
                "rounded-md text-muted-foreground bg-transparent",
                "hover:text-foreground hover:bg-muted",
                "focus-visible:ring-primary/40",
              ),
            className,
          )}
        />
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        Rerun
      </TooltipContent>
    </Tooltip>
  );
}

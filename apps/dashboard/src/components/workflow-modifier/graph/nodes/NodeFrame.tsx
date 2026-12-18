import type { JSX } from "react";
import type { ReactNode } from "react";
import { Handle, Position } from "@xyflow/react";
import type { LucideIcon } from "lucide-react";
import { CircleDot } from "lucide-react";
import { cn } from "@/lib/utils";

interface NodeFrameProps {
  icon: LucideIcon;
  kind: string;
  accentClass?: string;
  selected?: boolean;
  modified?: boolean;
  widthClass?: string;
  hasTarget?: boolean;
  hasSource?: boolean;
  children: ReactNode;
}

const HANDLE_CLASS = "!h-2.5 !w-2.5 !rounded-full";

export function NodeFrame({
  icon: Icon,
  kind,
  accentClass = "text-muted-foreground",
  selected = false,
  modified = false,
  widthClass = "w-60",
  hasTarget = false,
  hasSource = false,
  children,
}: NodeFrameProps): JSX.Element {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-card/80 shadow-sm backdrop-blur-sm transition-colors",
        "text-foreground",
        widthClass,
        modified && "border-l-2 border-l-primary",
        selected && "ring-2 ring-ring",
      )}
    >
      {hasTarget ? (
        <Handle type="target" position={Position.Left} id="in" className={HANDLE_CLASS} />
      ) : null}

      <div className="flex items-center gap-1.5 border-b border-border/60 px-2.5 py-1.5">
        <Icon aria-hidden className={cn("h-3.5 w-3.5 shrink-0", accentClass)} />
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {kind}
        </span>
        {modified ? (
          <CircleDot aria-hidden className="ml-auto h-3 w-3 shrink-0 text-primary" />
        ) : null}
      </div>

      <div className="px-2.5 py-2">{children}</div>

      {hasSource ? (
        <Handle type="source" position={Position.Right} id="out" className={HANDLE_CLASS} />
      ) : null}
    </div>
  );
}

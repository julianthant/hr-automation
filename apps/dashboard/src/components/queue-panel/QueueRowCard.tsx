import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { RowFooter, type RowFooterProps } from "./RowFooter";

export type RowAccent = "warning" | "success" | "destructive";

const ACCENT_BORDER: Record<RowAccent, string> = {
  warning: "border-l-warning",
  success: "border-l-success",
  destructive: "border-l-destructive",
};

export interface QueueRowCardProps {
  accent?: RowAccent;
  selected?: boolean;
  selectionTone?: "primary" | "muted";
  interactive?: boolean;
  rootProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string>;
  children: ReactNode;
  footer: RowFooterProps;
}

function retainRowFocus(row: HTMLDivElement | null) {
  if (!row) return;
  return () => {
    const id = row.dataset.queueEntryId;
    if (!id || row !== document.activeElement) return;
    const list = row.closest(".relay-queue-body");
    requestAnimationFrame(() => {
      if (!list?.isConnected || document.activeElement !== document.body) return;
      list.querySelector<HTMLElement>(`[data-queue-entry-id="${CSS.escape(id)}"]`)?.focus();
    });
  };
}

export function QueueRowCard({
  accent,
  selected,
  selectionTone = "primary",
  interactive = true,
  rootProps,
  children,
  footer,
}: QueueRowCardProps) {
  const muted = selectionTone === "muted";
  return (
    <div className="px-3 pt-2 first:pt-3">
      <div
        ref={retainRowFocus}
        {...rootProps}
        onKeyDown={event => { if (event.target === event.currentTarget) rootProps?.onKeyDown?.(event); }}
        className={cn(
          "group relative bg-card border border-border rounded-lg outline-none overflow-hidden transition-colors duration-100",
          accent && "border-l-[3px]",
          accent && ACCENT_BORDER[accent],
          interactive && "hover:border-ui-stroke-control",
          interactive && "focus-visible:ring-2 focus-visible:ring-primary cursor-pointer",
          !interactive && "cursor-default",
          selected && !muted && "border-ui-info/75 bg-ui-info/5",
          selected && muted && "border-primary/25",
          rootProps?.className,
        )}
      >
        {children}
        <RowFooter {...footer} />
      </div>
    </div>
  );
}

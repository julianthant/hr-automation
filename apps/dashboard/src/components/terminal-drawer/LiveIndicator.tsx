import { cn } from "@/lib/utils";

/** Stream status for the operator profile and open sessions drawer. */
export function LiveIndicator({
  connected,
  viewingHistory = false,
}: {
  connected: boolean;
  /** Viewing a past date — the stream isn't "live", so show a muted History pill. */
  viewingHistory?: boolean;
}) {
  if (viewingHistory) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-medium leading-none shrink-0 bg-muted text-muted-foreground border border-border"
      >
        <div aria-hidden className="w-[6px] h-[6px] rounded-full bg-muted-foreground" />
        History
      </div>
    );
  }
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-medium leading-none shrink-0",
        connected
          ? "bg-success/8 border border-success/20 text-success"
          : "bg-destructive/8 border border-destructive/20 text-destructive",
      )}
    >
      <div
        aria-hidden
        className={cn(
          "w-[6px] h-[6px] rounded-full",
          connected ? "bg-success motion-safe:animate-pulse" : "bg-destructive",
        )}
      />
      {connected ? "Live" : "Offline"}
    </div>
  );
}

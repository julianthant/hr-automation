import type { QueueState } from "../hooks/useEntries.js";
import { SharePointDownloadButton } from "@/components/run-modal/SharePointDownloadButton";

export function QueueLoadingSkeleton() {
  return (
    <div aria-hidden>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="px-5 py-3.5 border-b border-border">
          <div className="flex justify-between mb-2">
            <div className="h-4 w-32 rounded bg-muted motion-safe:animate-pulse" />
            <div className="h-4 w-16 rounded bg-muted motion-safe:animate-pulse" />
          </div>
          <div className="h-3 w-48 rounded bg-muted motion-safe:animate-pulse mt-1" />
          <div className="h-3 w-24 rounded bg-muted motion-safe:animate-pulse mt-2" />
        </div>
      ))}
    </div>
  );
}

export function QueueNotice({ state }: { state: QueueState }) {
  if (state === "live") return null;
  return <div role="status" className="px-3 py-2 text-xs text-ui-secondary">
    {state === "pending" ? "Loading queue…" : state === "retained"
      ? "Queue disconnected. Showing the last update." : "Queue unavailable. Waiting for a connection."}
  </div>;
}

export function QueueEmptyCta({ workflow }: { workflow: string }) {
  if (workflow === "sharepoint-download") {
    return (
      <div className="flex flex-col items-center gap-2">
        <SharePointDownloadButton variant="labeled" />
        <p className="text-xs text-muted-foreground">
          Downloads land in the roster folder every roster-backed run reads.
        </p>
      </div>
    );
  }

  return null;
}

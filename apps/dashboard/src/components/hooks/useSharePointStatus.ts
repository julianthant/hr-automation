import type { HotImportMeta } from "@/lib/hot-import-meta.js";
import type { SharePointDownloadStatus } from "@hr-automation/domain/sharepoint-download-status";
import { refreshRosters } from "./useRosters.js";
import { createPolledResource, type PolledResource } from "./resource-factory";

export function createSharePointStatus(refresh: () => void) {
  const status: PolledResource<SharePointDownloadStatus | null> = createPolledResource<SharePointDownloadStatus | null>({
    fetcher: async (signal) => {
      const resp = await fetch("/api/sharepoint-download/status", { signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const next = await resp.json() as SharePointDownloadStatus;
      const completion = next.lastCompletion?.ts;
      if (!signal.aborted && completion && completion !== status.peek()?.lastCompletion?.ts) refresh();
      return next;
    },
    intervalMs: 2_500,
    initial: null,
    resetWhenIdle: true,
    equals: statusesEqual,
  });
  return status;
}

const resource = createSharePointStatus(refreshRosters);

(import.meta as HotImportMeta).hot?.dispose(resource.dispose);

export function statusesEqual(
  a: SharePointDownloadStatus | null,
  b: SharePointDownloadStatus | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (a.inFlight !== b.inFlight || a.inFlightId !== b.inFlightId) return false;
  if ((a.current?.queueId ?? null) !== (b.current?.queueId ?? null)) return false;
  if ((a.current?.state ?? null) !== (b.current?.state ?? null)) return false;
  if (a.queued.length !== b.queued.length) return false;
  for (let i = 0; i < a.queued.length; i += 1) {
    if (a.queued[i].queueId !== b.queued[i].queueId) return false;
  }
  if ((a.lastCompletion?.ts ?? null) !== (b.lastCompletion?.ts ?? null)) return false;
  if ((a.lastCompletion?.ok ?? null) !== (b.lastCompletion?.ok ?? null)) return false;
  return true;
}

export function useSharePointStatus(enabled: boolean): SharePointDownloadStatus | null {
  return resource.useResource(enabled);
}

import type { HotImportMeta } from "@/lib/hot-import-meta.js";
import { createCachedResource } from "./resource-factory";

export interface RosterListing {
  filename: string;
  path: string;
  bytes: number;
  modifiedAt: string;
}

const resource = createCachedResource<RosterListing[]>({
  fetcher: async (signal) => {
    const resp = await fetch("/api/rosters", { signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as RosterListing[];
  },
  fallback: [],
});

(import.meta as HotImportMeta).hot?.dispose(resource.dispose);

export function prefetchRosters(): void {
  resource.prefetch();
}

export function refreshRosters(): void {
  resource.refresh();
}

export function useRosters(revalidate = false): RosterListing[] | null {
  return resource.useResource(revalidate);
}

export function useRostersError(): boolean {
  return resource.useError();
}

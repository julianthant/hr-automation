import type { HotImportMeta } from "@/lib/hot-import-meta.js";
import { createPolledResource } from "./resource-factory";

const resource = createPolledResource<Record<string, number>>({
  fetcher: async (signal) => {
    const res = await fetch("/api/queue-depth", { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as Record<string, number>;
  },
  intervalMs: 5_000,
  visibleOnly: true,
  equals: (a, b) => Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => a[key] === b[key]),
  initial: {},
});

(import.meta as HotImportMeta).hot?.dispose(resource.dispose);

export function useQueueDepth(): Record<string, number> {
  return resource.useResource();
}

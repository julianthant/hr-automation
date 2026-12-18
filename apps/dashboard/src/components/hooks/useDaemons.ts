import type { HotImportMeta } from "@/lib/hot-import-meta.js";
import type { DaemonInfo } from "@/components/shared/types";
import { createPolledResource } from "./resource-factory";

const resource = createPolledResource<DaemonInfo[]>({
  fetcher: async (signal) => {
    const res = await fetch("/api/daemons", { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as DaemonInfo[];
  },
  intervalMs: 2_000,
  visibleOnly: true,
  equals: (a, b) => a.length === 0 && b.length === 0,
  initial: [],
});

(import.meta as HotImportMeta).hot?.dispose(resource.dispose);

export function useDaemons(): DaemonInfo[] {
  return resource.useResource();
}

import { useNow } from "./useNow.js";

export function formatSeconds(diff: number): string {
  if (diff < 3600) {
    const m = Math.floor(diff / 60);
    const s = diff % 60;
    return `${m}m ${s.toString().padStart(2, "0")}s`;
  }
  if (diff < 86400) {
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  return h ? `${d}d ${h}h` : `${d}d`;
}

export function useElapsed(startTime: string | null): string {
  const now = useNow(Boolean(startTime));
  if (!startTime) return "";
  const start = new Date(startTime).getTime();
  const diff = Math.max(0, Math.floor((now - start) / 1000));
  return formatSeconds(diff);
}

export function formatDuration(startIso: string, endIso: string): string {
  const diff = Math.max(0, Math.floor((new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000));
  return formatSeconds(diff);
}

import { useRead } from "../hooks/read-resource.js";
import type { DataBank } from "@hr-automation/domain/workflow-design/data-bank";

export async function readDataBank(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`data-bank ${response.status}`);
  const body = await response.json() as { ok?: boolean; bank?: DataBank | null };
  if (!body.ok) throw new Error("Data Bank unavailable");
  return body.bank ?? null;
}

/**
 * Load the assembled Data Bank once (`GET /api/data-bank`) — the n8n-style
 * palette of every system operation + each workflow's real automation, built by
 * `npm run data-bank:build`. Workflow-agnostic, so it is fetched a single time
 * and shared across the editor. Degrades to `null` (no palette) on absence.
 */
export function useDataBank(): { bank: DataBank | null; loaded: boolean } {
  const { data: bank = null, loading } = useRead("/api/data-bank", readDataBank);
  const loaded = !loading;
  return { bank, loaded };
}

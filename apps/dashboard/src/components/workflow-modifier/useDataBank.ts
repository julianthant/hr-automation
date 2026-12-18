import { useRead } from "../hooks/read-resource.js";
import type { DataBank } from "@hr-automation/domain/workflow-design/data-bank";

export async function readDataBank(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`data-bank ${response.status}`);
  const body = await response.json() as { ok?: boolean; bank?: DataBank | null };
  if (!body.ok) throw new Error("Data Bank unavailable");
  return body.bank ?? null;
}

export function useDataBank(): { bank: DataBank | null; loaded: boolean } {
  const { data: bank = null, loading } = useRead("/api/data-bank", readDataBank);
  const loaded = !loading;
  return { bank, loaded };
}

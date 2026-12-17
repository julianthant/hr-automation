export const TERMINAL_NOT_FOUND_LABEL = "Not found";

export function isTerminalNotFoundEntry(entry: {
  workflow: string;
  status: string;
  data?: Record<string, unknown>;
}): boolean {
  if (entry.status !== "done") return false;
  const d = entry.data ?? {};
  return entry.workflow === "person-lookup" && d.activeStatus === "not-found";
}

export function queueStatusDisplayLabel(entry: {
  workflow: string;
  status: string;
  data?: Record<string, unknown>;
}): string {
  if (isTerminalNotFoundEntry(entry)) return TERMINAL_NOT_FOUND_LABEL;
  return entry.status;
}

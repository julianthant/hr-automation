export interface DemoNavPlace {
  workflow: string;
  rowId: string;
  tab: string | null;
}

export interface DemoNavHistory {
  places: DemoNavPlace[];
  index: number;
}

export const NAV_HISTORY_LIMIT = 50;

export function initNavHistory(place: DemoNavPlace): DemoNavHistory {
  return { places: [place], index: 0 };
}

export function samePlace(a: DemoNavPlace | undefined, b: DemoNavPlace | undefined): boolean {
  if (!a || !b) return false;
  return a.workflow === b.workflow && a.rowId === b.rowId && a.tab === b.tab;
}

export function currentPlace(history: DemoNavHistory): DemoNavPlace | undefined {
  return history.places[history.index];
}

export function canGoBack(history: DemoNavHistory): boolean {
  return history.index > 0;
}

export function canGoForward(history: DemoNavHistory): boolean {
  return history.index < history.places.length - 1;
}

export function pushPlace(history: DemoNavHistory, place: DemoNavPlace): DemoNavHistory {
  if (samePlace(currentPlace(history), place)) return history;
  const kept = history.places.slice(0, history.index + 1);
  kept.push(place);
  const overflow = Math.max(0, kept.length - NAV_HISTORY_LIMIT);
  const places = overflow > 0 ? kept.slice(overflow) : kept;
  return { places, index: places.length - 1 };
}

export function selectTab(history: DemoNavHistory, tab: string): DemoNavHistory {
  const place = currentPlace(history);
  return place ? pushPlace(history, { ...place, tab }) : history;
}

export function selectPlace(
  history: DemoNavHistory, workflow: string, rowId: string, rowWorkflow: string | undefined, tab: string | null,
) {
  return pushPlace(history, { workflow, rowId: rowWorkflow && rowWorkflow !== workflow ? "" : rowId, tab });
}

export function goBack(history: DemoNavHistory): DemoNavHistory {
  return canGoBack(history) ? { ...history, index: history.index - 1 } : history;
}

export function goForward(history: DemoNavHistory): DemoNavHistory {
  return canGoForward(history) ? { ...history, index: history.index + 1 } : history;
}

export function navDestinationLabel(
  history: DemoNavHistory,
  direction: "back" | "forward",
  nameRow: (rowId: string) => string | undefined,
): string | undefined {
  const target = history.places[direction === "back" ? history.index - 1 : history.index + 1];
  if (!target) return undefined;
  const row = nameRow(target.rowId);
  return row ? `${target.workflow} · ${row}` : target.workflow;
}

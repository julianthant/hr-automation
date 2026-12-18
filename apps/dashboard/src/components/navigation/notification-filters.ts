import type { AppNotification } from "@/lib/notifications";

export const ALL_FILTER = "all";
export const ERRORS_FILTER = "errors";
const CATEGORY_PREFIX = "category:";

export function categoryFilterId(category: string): string {
  return `${CATEGORY_PREFIX}${category}`;
}

export function categoryForNotification(n: AppNotification): string {
  const dot = n.kind.indexOf(".");
  return dot > 0 ? n.kind.slice(0, dot) : n.kind;
}

export function categoryLabel(category: string): string {
  switch (category) {
    case "run":
      return "Runs";
    case "ocr":
      return "OCR";
    default:
      return category.charAt(0).toUpperCase() + category.slice(1);
  }
}

export interface NotificationFilterChip {
  id: string;
  label: string;
  count: number;
  tone: "default" | "error";
}

export function buildNotificationFilters(
  list: AppNotification[],
): NotificationFilterChip[] {
  const chips: NotificationFilterChip[] = [
    { id: ALL_FILTER, label: "All", count: list.length, tone: "default" },
  ];

  const errorCount = list.reduce((sum, n) => (n.severity === "error" ? sum + 1 : sum), 0);
  if (errorCount > 0) {
    chips.push({ id: ERRORS_FILTER, label: "Errors", count: errorCount, tone: "error" });
  }

  const byCategory = new Map<string, number>();
  for (const n of list) {
    const cat = categoryForNotification(n);
    byCategory.set(cat, (byCategory.get(cat) ?? 0) + 1);
  }
  const categoryChips = [...byCategory.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([category, count]): NotificationFilterChip => ({
      id: categoryFilterId(category),
      label: categoryLabel(category),
      count,
      tone: "default",
    }));

  return [...chips, ...categoryChips];
}

export function filterNotifications(
  list: AppNotification[],
  filterId: string,
): AppNotification[] {
  if (filterId === ERRORS_FILTER) {
    return list.filter((n) => n.severity === "error");
  }
  if (filterId.startsWith(CATEGORY_PREFIX)) {
    const category = filterId.slice(CATEGORY_PREFIX.length);
    return list.filter((n) => categoryForNotification(n) === category);
  }
  return list;
}

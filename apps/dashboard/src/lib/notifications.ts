import { useSyncExternalStore } from "react";
import { toast, type ToastOptions } from "./notify";

export type NotificationSeverity = "success" | "info" | "warning" | "error" | "message";

export const NOTIFY_KINDS = {
  runCompleted: "run.completed",
  runFailed: "run.failed",
  runNotFound: "run.not_found",
  runCancelled: "run.cancelled",
  ocrAwaitingReview: "ocr.awaiting_review",
} as const;

export type NotificationKind = (typeof NOTIFY_KINDS)[keyof typeof NOTIFY_KINDS] | (string & {});

const KIND_SEVERITY: Record<string, NotificationSeverity> = {
  [NOTIFY_KINDS.runCompleted]: "success",
  [NOTIFY_KINDS.runFailed]: "error",
  [NOTIFY_KINDS.runNotFound]: "message",
  [NOTIFY_KINDS.runCancelled]: "warning",
  [NOTIFY_KINDS.ocrAwaitingReview]: "info",
};

export function severityForKind(kind: string, override?: NotificationSeverity): NotificationSeverity {
  return override ?? KIND_SEVERITY[kind] ?? "info";
}

export interface NotificationEntityRef {
  workflow: string;
  id: string;
  runId?: string;
  date?: string;
}

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  severity: NotificationSeverity;
  title: string;
  description?: string;
  source?: string;
  subject?: string;
  entityRef?: NotificationEntityRef;
  traceId?: string;
  dedupeKey?: string;
  ts: number;
  rerunnable?: boolean;
}

export function defaultDedupeKey(kind: string, ref?: NotificationEntityRef): string | undefined {
  if (!ref) return undefined;
  return `${ref.workflow}:${ref.id}:${ref.runId ?? ""}:${kind}`;
}

export const NOTIFICATION_CAP = 100;

export function mergeNotification(
  list: AppNotification[],
  n: AppNotification,
  cap = NOTIFICATION_CAP,
): AppNotification[] {
  const withoutDup = n.dedupeKey ? list.filter((x) => x.dedupeKey !== n.dedupeKey) : list;
  const next = [n, ...withoutDup].sort((a, b) => b.ts - a.ts);
  return next.length > cap ? next.slice(0, cap) : next;
}

export function mergeNotificationLists(
  primary: AppNotification[],
  secondary: AppNotification[],
  cap = NOTIFICATION_CAP,
): AppNotification[] {
  const seen = new Set<string>();
  const out: AppNotification[] = [];
  for (const n of [...primary, ...secondary]) {
    const key = n.dedupeKey ?? n.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  out.sort((a, b) => b.ts - a.ts);
  return out.length > cap ? out.slice(0, cap) : out;
}

export function countUnread(list: AppNotification[], lastSeenAt: number): number {
  return list.reduce((c, n) => (n.ts > lastSeenAt ? c + 1 : c), 0);
}

let store: AppNotification[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of [...listeners]) l();
}

export function subscribeNotifications(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getNotificationsSnapshot(): AppNotification[] {
  return store;
}

export function recordNotification(n: AppNotification): void {
  store = mergeNotification(store, n);
  updateInbox("record", [n]);
  emit();
}

export function __resetNotifications(): void {
  store = [];
  emit();
}

let seq = 0;
function makeId(): string {
  seq += 1;
  return `ntf-${Date.now().toString(36)}-${seq.toString(36)}`;
}

function toastBySeverity(
  severity: NotificationSeverity,
  title: string,
  opts: ToastOptions,
): string | number {
  switch (severity) {
    case "success":
      return toast.success(title, opts);
    case "warning":
      return toast.warning(title, opts);
    case "error":
      return toast.error(title, opts);
    case "message":
      return toast.message(title, opts);
    case "info":
    default:
      return toast.info(title, opts);
  }
}

export interface NotifySpec {
  kind: NotificationKind;
  severity?: NotificationSeverity;
  title: string;
  description?: string;
  source?: string;
  subject?: string;
  entityRef?: NotificationEntityRef;
  traceId?: string;
  dedupeKey?: string;
  rerunnable?: boolean;
  toast?: boolean;
  inbox?: boolean;
  toastOptions?: ToastOptions;
}

export function notify(spec: NotifySpec): string | number | undefined {
  const severity = severityForKind(spec.kind, spec.severity);
  const dedupeKey = spec.dedupeKey ?? defaultDedupeKey(spec.kind, spec.entityRef);

  if (spec.inbox !== false) {
    recordNotification({
      id: makeId(),
      kind: spec.kind,
      severity,
      title: spec.title,
      description: spec.description,
      source: spec.source,
      subject: spec.subject,
      entityRef: spec.entityRef,
      traceId: spec.traceId,
      dedupeKey,
      ts: Date.now(),
      rerunnable: spec.rerunnable,
    });
  }

  if (spec.toast === false) return spec.toastOptions?.id;
  const opts: ToastOptions = { description: spec.description, ...spec.toastOptions };
  return toastBySeverity(severity, spec.title, opts);
}

export function useNotificationFeed(): AppNotification[] {
  return useSyncExternalStore(
    subscribeNotifications,
    getNotificationsSnapshot,
    getNotificationsSnapshot,
  );
}

type InboxRow = {key: string; state: "read" | "unread" | "dismiss" | "record"; item: AppNotification | null};
const inboxKey = (n: AppNotification) => n.dedupeKey ?? n.id;
let pending = Promise.resolve();

export function updateInbox(action: InboxRow["state"], items: AppNotification[]) {
  if (!items.length || typeof window === "undefined") return;
  pending = pending.then(async () => {
    const result = await fetch("/api/notifications", {
      method: "POST", headers: {"Content-Type":"application/json"},
      body: JSON.stringify({action, items}), keepalive: action !== "record" && items.length === 1,
    });
    if (!result.ok) throw new Error("Inbox update failed");
  }).catch(() => { toast.error("Couldn’t save notifications", {description: "Changes may be lost on reload."}); });
}

export async function readInbox(signal: AbortSignal): Promise<InboxRow[]> {
  await pending;
  signal.throwIfAborted();
  const response = await fetch("/api/notifications", {signal, cache:"no-store"});
  if (!response.ok) throw new Error("Inbox unavailable");
  return response.json() as Promise<InboxRow[]>;
}

export { inboxKey };

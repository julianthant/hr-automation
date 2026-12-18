import { useMemo, useState } from "react";
import { useLastSuccess, useRead } from "../hooks/read-resource.js";
import { Bell, CheckCheck, ListFilter, Mail, MailOpen, Trash2, X, RotateCw, CheckCircle2, Info, AlertTriangle, XOctagon, type LucideIcon } from "lucide-react";
import { useRunLauncher } from "../run-modal/run-launch-context";
import {
  NOTIFY_KINDS,
  mergeNotificationLists,
  useNotificationFeed, inboxKey, updateInbox, readInbox,
  type AppNotification,
  type NotificationEntityRef,
  type NotificationSeverity,
} from "@/lib/notifications";
import {
  ALL_FILTER,
  buildNotificationFilters,
  filterNotifications,
} from "./notification-filters";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import "../../relay/notifications.css";
import { cn } from "@/lib/utils";
import { useWorkflows, autoLabel } from "@/lib/workflows-context";
import type { FailureRow } from "@/components/shared/types";

export interface NotificationBellProps {
  /** From useEntries — Record<workflow, count> of failures for the navbar date. */
  failureCounts: Record<string, number>;
  /** Current navbar date (YYYY-MM-DD). */
  date: string;
  /** Deep-link to the row a notification is about. */
  onOpen: (ref: NotificationEntityRef) => void;
}

const LAST_SEEN_KEY = "notification-bell-last-seen";
const FAILURES_ACK_KEY = "notification-bell-failures-ack";


/** Per-severity card icon + tone — token classes only (no palette/hex). */
const SEVERITY_CARD: Record<NotificationSeverity, { Icon: LucideIcon; icon: string; dot: string }> = {
  success: { Icon: CheckCircle2, icon: "text-success", dot: "bg-success/80" },
  info: { Icon: Info, icon: "text-info", dot: "bg-info/80" },
  warning: { Icon: AlertTriangle, icon: "text-warning", dot: "bg-warning/80" },
  error: { Icon: XOctagon, icon: "text-destructive", dot: "bg-destructive/80" },
  message: { Icon: Bell, icon: "text-muted-foreground", dot: "bg-muted-foreground/60" },
};

/** Map a backend `/api/failures` row onto the shared notification shape. */
function failureRowToNotification(row: FailureRow): AppNotification {
  const hasTitle = Boolean(row.title);
  return {
    id: `fail-${row.workflow}:${row.id}:${row.runId}`,
    kind: NOTIFY_KINDS.runFailed,
    severity: "error",
    title: hasTitle ? row.title : row.error,
    description: hasTitle ? row.error : undefined,
    source: row.workflow,
    entityRef: { workflow: row.workflow, id: row.id, runId: row.runId, date: row.date },
    traceId: row.traceId,
    dedupeKey: `${row.workflow}:${row.id}:${row.runId}:${NOTIFY_KINDS.runFailed}`,
    ts: Date.parse(row.ts) || 0,
    rerunnable: true,
  };
}

export async function readFailures(key: { date: string; total: number }, signal: AbortSignal) {
  const response = await fetch("/api/failures?date=" + encodeURIComponent(key.date), { signal });
  if (!response.ok) throw new Error("History unavailable");
  const rows = await response.json() as FailureRow[];
  return { total: key.total, items: rows.map(failureRowToNotification) };
}

export async function readHistory(_open: boolean, signal: AbortSignal) {
  const rows = await readInbox(signal);
  const overrides = new Map<string, boolean>();
  const dismissed = new Set<string>();
  for (const row of rows) {
    if (row.state === "read" || row.state === "unread") overrides.set(row.key, row.state === "unread");
    if (row.state === "dismiss") dismissed.add(row.key);
  }
  return { items: rows.flatMap(row => row.item ? [row.item] : []), overrides, dismissed };
}

function readNumber(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    return raw ? parseInt(raw, 10) || 0 : 0;
  } catch {
    return 0;
  }
}

function writeNumber(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* ignore localStorage errors */
  }
}

function RerunButton({ workflow, id, runId, close }: {
  workflow: string; id: string; runId: string; close: () => void;
}) {
  const launch = useRunLauncher();
  if (!runId) return null;
  return (
    <button type="button" title="Rerun" aria-label={"Rerun failed run " + id}
      onClick={event => {
        event.stopPropagation();
        close();
        launch({ workflow, source: { workflow, id, runId } });
      }}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer",
        "text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors",
        "outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:opacity-50 disabled:cursor-default",
      )}
    >
      <RotateCw className="h-3 w-3" aria-hidden />
    </button>
  );
}

/**
 * Navbar notification center. Aggregates the live in-session notification feed
 * (everything routed through `notify()` — see `@/lib/notifications`) with an
 * on-open `/api/failures` backfill (cross-workflow + historical failures),
 * deduped by key. The unread badge tracks two streams without double-counting:
 * unseen failures (`failureCounts` − ack, the original failure-bell behaviour)
 * plus unseen non-failure notifications (a `lastSeenAt` timestamp watermark).
 */
export function NotificationBell({ failureCounts, date, onOpen }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [lastSeenAt, setLastSeenAt] = useState<number>(() => readNumber(LAST_SEEN_KEY));
  const [failureAck, setFailureAck] = useState<number>(() => readNumber(FAILURES_ACK_KEY));
  const [filter, setFilter] = useState<string>(ALL_FILTER);

  const [unreadOnly, setUnreadOnly] = useState(false);
  const [overrides, setOverrides] = useState(new Map<string, boolean>());
  const [dismissed, setDismissed] = useState(new Set<string>());
  const live = useNotificationFeed();
  const inbox = useRead(open, readHistory);
  const history = useLastSuccess("inbox", inbox.data);
  const historyError = !!inbox.error;
  function dismiss(items: AppNotification[]) {
    setDismissed(previous => new Set([...previous, ...items.map(inboxKey)]));
    updateInbox("dismiss", items);
  }
  const registered = useWorkflows();
  const labelFor = (wf: string) => registered.find(r => r.name === wf)?.label ?? autoLabel(wf);
  const failureTotal = Object.values(failureCounts).reduce((sum, n) => sum + n, 0);
  const key = useMemo(() => open || failureTotal ? { date, total: failureTotal, open } : null, [open, date, failureTotal]);
  const failures = useRead(key, readFailures);
  const loaded = useLastSuccess(date, failures.data);
  const loading = failures.loading || inbox.loading;
  const backfillError = !!failures.error;
  const merged = useMemo(() => mergeNotificationLists(live, [...(history?.items ?? []), ...(loaded?.items ?? [])], 400),
    [live, history, loaded]);
  const feed = useMemo(() => merged.filter(n => !dismissed.has(inboxKey(n)) && !history?.dismissed.has(inboxKey(n)))
    .slice(0, 100), [merged, dismissed, history]);
  const isUnread = (n: AppNotification) => overrides.get(inboxKey(n)) ?? history?.overrides.get(inboxKey(n)) ?? n.ts > lastSeenAt;
  const knownUnread = feed.filter(isUnread);
  // Counts can arrive before the corresponding live notification. Include
  // unseen failures without counting read or dismissed history a second time.
  const accounted = loaded
    ? Math.max(loaded.total, merged.filter(n => n.kind === NOTIFY_KINDS.runFailed && n.entityRef?.date === date).length)
    : failureAck + knownUnread.filter(n => n.kind === NOTIFY_KINDS.runFailed).length;
  const unread = knownUnread.length + Math.max(0, failureTotal - accounted);
  const filterChips = useMemo(() => buildNotificationFilters(feed), [feed]);
  const category = filterChips.some(chip => chip.id === filter) ? filter : ALL_FILTER;
  const visible = filterNotifications(unreadOnly ? knownUnread : feed, category);
  const priority = (n: AppNotification) => isUnread(n) && (n.severity === "error" || n.severity === "warning" || n.kind === NOTIFY_KINDS.ocrAwaitingReview);
  const groups = [
    { label: "Needs you", items: visible.filter(priority) },
    { label: "Recent", items: visible.filter(n => !priority(n)) },
  ];

  function markAllRead() {
    const now = Date.now();
    setLastSeenAt(now);
    writeNumber(LAST_SEEN_KEY, now);
    setFailureAck(failureTotal);
    writeNumber(FAILURES_ACK_KEY, failureTotal);
    setOverrides(new Map(feed.map(n => [inboxKey(n), false])));
    updateInbox("read", feed);
  }

  function mark(n: AppNotification, unread: boolean) {
    setOverrides(previous => new Map(previous).set(inboxKey(n), unread));
    updateInbox(unread ? "unread" : "read", [n]);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="notice-bell" title="Notifications"
          aria-label={"Notifications, " + unread + " unread"}>
          <Bell aria-hidden />
          {unread > 0 && <span aria-hidden className="notice-bell-status">
            <span className="notice-bell-dot" /><span className="notice-bell-count">{unread > 99 ? "99+" : unread}</span>
          </span>}
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label="Notifications" align="start" sideOffset={8} collisionPadding={10}
        className="notice-popover" onOpenAutoFocus={event => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}>
        <header className="notice-popover-head">
          <h2 className="notice-popover-title">Notifications</h2>
          <div role="group" aria-label="Show notifications" className="notice-choice">
            <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>All</button>
            <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>Unread</button>
          </div>
          <span className="notice-popover-actions">
            {filterChips.length > 1 && <label className="notice-filter" title="Filter notifications">
              <ListFilter aria-hidden />
              <select aria-label="Filter notifications" value={category} onChange={e => setFilter(e.target.value)}>
                {filterChips.map(chip => <option key={chip.id} value={chip.id}>{chip.label} ({chip.count})</option>)}
              </select>
            </label>}
            <button type="button" title="Mark all read" aria-label="Mark all read"
              disabled={!unread || loading || backfillError} onClick={markAllRead}><CheckCheck aria-hidden /></button>
            <button type="button" title="Clear visible notifications" aria-label="Clear visible notifications"
              disabled={!visible.length || loading} onClick={() => dismiss(visible)}>
              <Trash2 aria-hidden />
            </button>
          </span>
        </header>
        {category !== ALL_FILTER && <button type="button" className="notice-reset" onClick={() => setFilter(ALL_FILTER)}>
          {filterChips.find(chip => chip.id === category)?.label}<X aria-label="Clear filter" />
        </button>}
        <div className="notice-popover-scroll">
          {(backfillError || historyError) && <p role="alert" className="notice-message">Couldn’t load notification history. Reopen to retry.</p>}
          {!visible.length && !backfillError && !historyError && <div className="notice-empty" role="status">
            <Bell aria-hidden />
            <strong>{loading ? "Loading notifications…" : unreadOnly ? "No unread notifications" : category !== ALL_FILTER ? "No matches" : "No notifications"}</strong>
            {!loading && !unreadOnly && category === ALL_FILTER && <p>Failed runs and requests for review appear here.</p>}
          </div>}
          {groups.map(group => group.items.length > 0 && <section key={group.label} className="notice-group">
            <h3 className="notice-group-label">{group.label}</h3>
            <ul className="notice-list">
              {group.items.map(n => {
                const {Icon, icon} = SEVERITY_CARD[n.severity];
                const ref = n.entityRef;
                const unread = isUnread(n);
                const action = unread ? "Mark as read" : "Mark as unread";
                return <li key={n.id} className="notice-row" data-unread={unread || undefined}>
                  <button type="button" className="notice-main" disabled={!ref} onClick={() => {
                    if (!ref) return;
                    mark(n, false);
                    setOpen(false);
                    onOpen(ref);
                  }}>
                    <span className="notice-head">
                      <Icon aria-hidden className={icon} />
                      <span className="notice-title">{n.title}</span>
                      {unread && <span aria-label="Unread" className="notice-unread" />}
                      <span className="notice-age" title={new Date(n.ts).toLocaleString()}>{shortTime(n.ts)}</span>
                    </span>
                    {n.description && <span className="notice-detail">{n.description}</span>}
                    <span className="notice-meta">{[n.source && labelFor(n.source), n.traceId ?? ref?.id].filter(Boolean).join(" · ")}</span>
                  </button>
                  <span className="notice-action">
                    {n.rerunnable && ref && <RerunButton workflow={ref.workflow} id={ref.id} runId={ref.runId ?? ""} close={() => setOpen(false)} />}
                    <button type="button" title={action} aria-label={action} onClick={() => mark(n, !unread)}>
                      {unread ? <MailOpen aria-hidden /> : <Mail aria-hidden />}
                    </button>
                    <button type="button" title="Dismiss for this session" aria-label="Dismiss notification"
                      onClick={() => dismiss([n])}><X aria-hidden /></button>
                  </span>
                </li>;
              })}
            </ul>
          </section>)}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function shortTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

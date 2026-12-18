import { notify, NOTIFY_KINDS, type NotificationEntityRef } from "./notifications.js";
import { fireDesktopNotification, type NotifySettings } from "./desktop-notifications.js";
import { resolveActionToastsForEntry } from "../components/hooks/useActionToasts.js";
import type { TrackerEntry } from "../components/shared/types.js";
import { isTerminalNotFoundEntry } from "@hr-automation/domain/tracker-terminal-display";
import {
  buildDisplayNameEntries, buildDisplayNameMap, resolveEntryName, type groupMergedEntries,
} from "../components/shared/entry-display.js";

type Groups = ReturnType<typeof groupMergedEntries>;
interface Options {
  date: string;
  wfLabel: string;
  preferences: NotifySettings;
  select: (id: string) => void;
}

function reviewing(entry: TrackerEntry) {
  return entry.workflow === "ocr" && entry.status === "running" && entry.step === "awaiting-approval";
}

export function queueTransitions(previous: Groups, groups: Groups) {
  const prior = new Map(previous.map(g => [g.primary.id, g.primary]));
  return groups.flatMap(({ primary: entry }) => {
    const old = prior.get(entry.id);
    if (!old) return [];
    const review = !reviewing(old) && reviewing(entry);
    const status = old.status !== entry.status;
    return status || review ? [{ entry, status, review }] : [];
  });
}

export function reportQueueChanges(entries: TrackerEntry[], groups: Groups, previous: Groups, options: Options) {
  const changes = queueTransitions(previous, groups);
  if (!changes.length) return;
  const visibleEntries = groups.map(g => g.primary);
  const names = buildDisplayNameMap(buildDisplayNameEntries({ visibleEntries, sourceEntries: entries }), options.wfLabel);
  for (const { entry, review, status } of changes) {
    const name = resolveEntryName(entry, names);
    if (review) reportReview(entry, name, options);
    if (status) reportStatus(entry, name, options);
  }
}

function reportReview(entry: TrackerEntry, name: string, { date, wfLabel, preferences, select }: Options) {
  notify({
    kind: NOTIFY_KINDS.ocrAwaitingReview,
    title: `${name} ready for approval`,
    description: `${wfLabel} is awaiting review`,
    source: entry.workflow,
    subject: name,
    entityRef: { workflow: entry.workflow, id: entry.id, runId: entry.runId, date },
    traceId: entry.data?.__traceId,
    toast: false,
  });
  if (preferences.awaitingReview) {
    fireDesktopNotification({
      title: `${wfLabel} — awaiting review`,
      body: `${name} is ready for approval`,
      tag: `review-${entry.id}`,
      onClick: () => select(entry.id),
    });
  }
}

function reportStatus(entry: TrackerEntry, name: string, { date, wfLabel, preferences, select }: Options) {
  resolveActionToastsForEntry(entry);
  const isCancelled = entry.status === "failed" && entry.step === "cancelled";
  const entityRef: NotificationEntityRef = {
    workflow: entry.workflow,
    id: entry.id,
    runId: entry.runId,
    date,
  };
  const traceId = entry.data?.__traceId;
  if (entry.status === "done") {
    const missing = isTerminalNotFoundEntry(entry);
    notify({
      kind: missing ? NOTIFY_KINDS.runNotFound : NOTIFY_KINDS.runCompleted,
      title: missing ? `${name} not found` : `${name} completed`,
      description: missing ? `${wfLabel} finished with no UCPath match` : `${wfLabel} finished`,
      source: entry.workflow, subject: name, entityRef, traceId, toastOptions: { duration: 5000 },
    });
  } else if (entry.status === "failed" && !isCancelled) {
    notify({
      kind: NOTIFY_KINDS.runFailed,
      title: `${name} failed`,
      description: entry.error || "Unknown error",
      source: entry.workflow,
      subject: name,
      entityRef,
      traceId,
      rerunnable: true,
      toastOptions: { duration: 8000 },
    });
    if (preferences.failure) {
      fireDesktopNotification({
        title: `${wfLabel} failed`,
        body: `${name} — ${entry.error || "Unknown error"}`,
        tag: `fail-${entry.id}`,
        onClick: () => select(entry.id),
      });
    }
  }
}

import { existsSync, readFileSync } from "node:fs";

import { dateLocal, rowFilePath, type TrackerEntry } from "@hr-automation/tracker/jsonl";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";
import {
  buildTrackerQueueSurfaces,
  type TrackerQueueGroupSurface,
} from "@hr-automation/domain/queue-surfaces";
import {
  dedupeLatestByIdWithCarriedEmplId,
  groupMergedTrackerEntries,
} from "@hr-automation/domain/queue-row-count";
import {
  buildWorkflowRunProjection,
  buildProjectionFromQueueSurface,
} from "@hr-automation/domain/workflow-runtime/projection";
import {
  resolveQueueRowStatus,
  type QueueRowStatusTag,
  type StatusExtensionEntry,
} from "@hr-automation/domain/queue-row-status";
import "@hr-automation/domain/queue-row-status-index";
import {
  resolveEntryName,
  resolveEntryId,
  buildDisplayNameMap,
} from "../../../apps/dashboard/src/components/shared/entry-display.js";
import type { TrackerEntry as DashboardTrackerEntry } from "../../../apps/dashboard/src/components/shared/types.js";

export interface RowSnapshot {
  workflow: string;
  itemId: string;
  runId: string;
  status: string;
  statusLabel: string;
  secondaryTag?: { text: string; title: string };
  step: string | undefined;
  archetype: string;
  title: string;
  displayId: string;
  subtitle: string | undefined;
  surfaceType: string;
  rowTypeLabel: string;
  surfacePlacement: "flat" | "grouped" | "missing";
  parentRunId: string | null;
  data: Record<string, string>;
  error?: string;
}

export interface GroupAnchorSnapshot {
  kind: "operation" | "preview";
  workflowId: string;
  title: string;
  subtitle: string | undefined;
  status: string;
  rowTypeLabel: string;
  surfaceType: string;
  memberCount: number;
}

function readTrackerEntries(dir: string, workflow: string): TrackerEntry[] {
  const path = rowFilePath(workflow, dateLocal(), dir);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as TrackerEntry);
}

const TRACE_ID_RE = /\b[a-z0-9]{2,}-\d{6}-[a-z0-9]{4}\b/g;
function scrubTraceId(value: string | undefined): string | undefined {
  return value === undefined ? undefined : value.replace(TRACE_ID_RE, "<traceId>");
}

function scrubData(data: Record<string, string>): Record<string, string> {
  const out = { ...data };
  if (typeof out.__traceId === "string") out.__traceId = "<traceId>";
  return out;
}

function collapseToLatestPrimaries(entries: TrackerEntry[]): TrackerEntry[] {
  const latestById = dedupeLatestByIdWithCarriedEmplId(entries);
  return groupMergedTrackerEntries(latestById).map((group) => group.primary);
}

function latestEntryForRunId(entries: TrackerEntry[], runId: string): TrackerEntry | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    if (entry.runId === runId || entry.id === runId) return entry;
  }
  return undefined;
}

const STATUS_LABELS: Record<string, string> = {
  running: "Running",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
  pending: "Queued",
  skipped: "Skipped",
  needsReview: "awaiting review",
  notFound: "Not found",
};

function resolveStatusForSnapshot(entry: TrackerEntry): {
  derivedStatus: string | null;
  secondaryTag: QueueRowStatusTag | null;
} {
  const statusEntry = entry as unknown as StatusExtensionEntry;
  const derivedStatus = resolveQueueRowStatus(statusEntry, { isDone: false }).derivedStatus;
  const isDone = entry.status === "done" && derivedStatus !== "needsReview";
  const secondaryTag = resolveQueueRowStatus(statusEntry, { isDone }).secondaryTag;
  return { derivedStatus, secondaryTag };
}

function statusLabelFor(entry: TrackerEntry, derivedStatus: string | null): string {
  if (entry.status === "failed" && entry.step === "cancelled") return STATUS_LABELS.cancelled!;
  if (derivedStatus && STATUS_LABELS[derivedStatus]) return STATUS_LABELS[derivedStatus]!;
  return STATUS_LABELS[entry.status] ?? entry.status;
}

export interface SnapshotRowOpts {
  trackerDir: string;
  workflow: string;
  runId: string;
  workflowLabel?: string;
}

export function snapshotRow(opts: SnapshotRowOpts): RowSnapshot {
  const entries = readTrackerEntries(opts.trackerDir, opts.workflow);
  const entry = latestEntryForRunId(entries, opts.runId);
  if (!entry) {
    return {
      workflow: opts.workflow,
      itemId: "",
      runId: opts.runId,
      status: "missing",
      statusLabel: "Missing",
      step: undefined,
      archetype: "missing",
      title: "",
      displayId: "",
      subtitle: undefined,
      surfaceType: "missing",
      rowTypeLabel: "missing",
      surfacePlacement: "missing",
      parentRunId: null,
      data: {},
    };
  }

  const dashEntries = entries as unknown as DashboardTrackerEntry[];
  const displayNames = buildDisplayNameMap(dashEntries, opts.workflowLabel ?? entry.workflow);
  const title = resolveEntryName(entry as unknown as DashboardTrackerEntry, displayNames);
  const displayId = resolveEntryId(entry as unknown as DashboardTrackerEntry);

  const projection = buildWorkflowRunProjection(entry, {});

  const { derivedStatus, secondaryTag } = resolveStatusForSnapshot(entry);

  const primaries = collapseToLatestPrimaries(entries);
  const surfaces = buildTrackerQueueSurfaces({
    entries: primaries,
    delegationSourceEntries: primaries,
  });
  const runIdKey = entry.runId ?? entry.id;
  const inFlat = surfaces.flatEntries.some((e) => (e.runId ?? e.id) === runIdKey);
  const inGroup = surfaces.groupRows.some((group) =>
    group.parentRunId === runIdKey
      || group.members.some((m) => (m.runId ?? m.id) === runIdKey)
      || (group.kind === "preview"
        && (group.parent.runId ?? group.parent.id) === runIdKey),
  );
  const surfacePlacement: RowSnapshot["surfacePlacement"] = inFlat
    ? "flat"
    : inGroup
      ? "grouped"
      : "missing";

  return {
    workflow: entry.workflow,
    itemId: entry.id,
    runId: runIdKey,
    status: entry.status,
    statusLabel: statusLabelFor(entry, derivedStatus),
    ...(secondaryTag ? { secondaryTag: { text: secondaryTag.text, title: secondaryTag.title } } : {}),
    step: entry.step,
    archetype: resolveRowArchetype(entry),
    title: scrubTraceId(title)!,
    displayId: scrubTraceId(displayId)!,
    subtitle: scrubTraceId(projection.subtitle),
    surfaceType: projection.surfaceType,
    rowTypeLabel: projection.rowTypeLabel,
    surfacePlacement,
    parentRunId: entry.parentRunId ?? null,
    data: scrubData(entry.data ?? {}),
    ...(entry.error ? { error: entry.error } : {}),
  };
}

export interface SnapshotGroupAnchorOpts {
  trackerDir: string;
  workflow: string;
  parentRunId: string;
  workflowLabel?: string;
}

function findGroupSurface(
  surfaces: ReturnType<typeof buildTrackerQueueSurfaces>,
  parentRunId: string,
): TrackerQueueGroupSurface | undefined {
  return surfaces.groupRows.find((group) => {
    if (group.parentRunId === parentRunId) return true;
    if (group.kind === "preview" && (group.parent.runId ?? group.parent.id) === parentRunId) {
      return true;
    }
    return group.members.some((m) => (m.runId ?? m.id) === parentRunId);
  });
}

export function snapshotGroupAnchor(opts: SnapshotGroupAnchorOpts): GroupAnchorSnapshot {
  const entries = readTrackerEntries(opts.trackerDir, opts.workflow);
  const primaries = collapseToLatestPrimaries(entries);
  const surfaces = buildTrackerQueueSurfaces({
    entries: primaries,
    delegationSourceEntries: primaries,
  });
  const surface = findGroupSurface(surfaces, opts.parentRunId);
  if (!surface) {
    return {
      kind: "operation",
      workflowId: opts.workflow,
      title: "",
      subtitle: undefined,
      status: "missing",
      rowTypeLabel: "missing",
      surfaceType: "missing",
      memberCount: 0,
    };
  }
  const projection = buildProjectionFromQueueSurface(surface, {});
  return {
    kind: surface.kind,
    workflowId: projection.workflowId,
    title: scrubTraceId(projection.title)!,
    subtitle: scrubTraceId(projection.subtitle),
    status: projection.status,
    rowTypeLabel: projection.rowTypeLabel,
    surfaceType: projection.surfaceType,
    memberCount: surface.members.length,
  };
}

export function readRowTimeline(opts: SnapshotRowOpts): TrackerEntry[] {
  const entries = readTrackerEntries(opts.trackerDir, opts.workflow);
  return entries.filter((e) => e.runId === opts.runId || e.id === opts.runId);
}

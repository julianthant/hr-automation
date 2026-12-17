import type { TrackerEntry } from "./tracker-entry.js";
import { isDelegatedOcrAwaitingApprovalEntry } from "./prep-rows.js";
import {
  countQueuedTopLevelQueueSurfaceRows,
  countQueueSurfaces,
  countTopLevelQueueSurfaceRows,
} from "./queue-surfaces.js";
import { resolveRowArchetype } from "./row-archetype.js";
import type { WorkflowRuntimePolicyLookup } from "./workflow-runtime/registry.js";
import { isUcpathEmployeeId } from "./identity/eid.js";

function activityTimestamp(e: TrackerEntry): string {
  const first = (e as TrackerEntry & { firstLogTs?: string }).firstLogTs;
  return (typeof first === "string" && first.length > 0 ? first : null) || e.timestamp || "";
}

export interface MergedEntryGroup {
  primary: TrackerEntry;
  siblings: TrackerEntry[];
}

function canonicalMergeKey(e: TrackerEntry): string {
  const eid = e.data?.emplId;
  return typeof eid === "string" && eid.length > 0 ? eid : e.id;
}

function isEidKeyedSearch(e: TrackerEntry): boolean {
  const data = e.data ?? {};
  if (data.__subjectKind === "eid") return true;
  const searchName = typeof data.searchName === "string" ? data.searchName.trim() : "";
  if (searchName && isUcpathEmployeeId(searchName)) return true;

  return isUcpathEmployeeId(e.id);
}

function compareMergedPrimaries(a: TrackerEntry, b: TrackerEntry): number {
  const aEid = isEidKeyedSearch(a);
  const bEid = isEidKeyedSearch(b);
  if (aEid !== bEid) return aEid ? -1 : 1;
  return activityTimestamp(b).localeCompare(activityTimestamp(a));
}

export function groupMergedTrackerEntries(entries: TrackerEntry[]): MergedEntryGroup[] {
  const buckets = new Map<string, TrackerEntry[]>();
  for (const e of entries) {
    const key = canonicalMergeKey(e);
    const bucket = buckets.get(key) ?? [];
    bucket.push(e);
    buckets.set(key, bucket);
  }
  const groups: MergedEntryGroup[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.length === 1) {
      groups.push({ primary: bucket[0], siblings: [] });
      continue;
    }
    const sorted = [...bucket].sort(compareMergedPrimaries);
    const [primary, ...siblings] = sorted;
    groups.push({ primary, siblings });
  }
  return groups;
}

export function dedupeLatestByIdWithCarriedEmplId(raw: TrackerEntry[]): TrackerEntry[] {
  const latest = new Map<string, TrackerEntry>();
  const resolvedEmplIds = new Map<string, string>();

  for (const entry of raw) {
    const prev = latest.get(entry.id);
    if (!prev || prev.timestamp <= entry.timestamp) {
      latest.set(entry.id, entry);
    }
    const emplId = entry.data?.emplId;
    if (typeof emplId === "string" && emplId.length > 0) {
      resolvedEmplIds.set(entry.id, emplId);
    }
  }

  return [...latest.values()].map((entry) => {
    const carried = resolvedEmplIds.get(entry.id);
    const data =
      carried && (!entry.data?.emplId || entry.data.emplId.length === 0)
        ? { ...(entry.data ?? {}), emplId: carried }
        : entry.data;
    return data === entry.data ? entry : { ...entry, data };
  });
}

function isPrepareMode(e: TrackerEntry): boolean {
  return resolveRowArchetype(e) === "operation" && e.data?.mode === "prepare";
}

function isDiscardedPrepForQueueStrip(e: TrackerEntry): boolean {
  if (!isPrepareMode(e)) return false;
  return e.status === "failed" && e.step === "discarded";
}

function isApprovedPrepForQueueStrip(e: TrackerEntry): boolean {
  if (e.workflow === "ocr") return false;
  if (!isPrepareMode(e)) return false;
  return e.status === "done" && e.step === "approved";
}

function isAuthRunningForQueueStrip(e: TrackerEntry): boolean {
  return e.status === "running" && Boolean(e.step?.startsWith("auth:"));
}

function rollupStatusKey(e: TrackerEntry): string {
  if (e.status === "failed" && (e.step === "cancelled" || e.step === "discarded")) {
    return "cancelled";
  }
  return e.status;
}

function isQueueLikeForQueueStrip(e: TrackerEntry): boolean {
  return (
    e.status === "pending" ||
    e.status === "skipped" ||
    isAuthRunningForQueueStrip(e) ||

    isDelegatedOcrAwaitingApprovalEntry(e)
  );
}

function rollupOperationMembersToQueueStripSynth(
  parentRunId: string,
  members: readonly TrackerEntry[],
): TrackerEntry {
  const wf = members[0]?.workflow ?? "";
  const ts = members[0]?.timestamp ?? new Date().toISOString();

  const keys = members.map(rollupStatusKey);
  let status: TrackerEntry["status"];
  let step: string | undefined;
  if (members.some((m) => isQueueLikeForQueueStrip(m))) {
    status = "pending";
  } else if (keys.some((k) => k === "running")) {
    status = "running";
  } else if (keys.some((k) => k === "failed") && !keys.some((k) => k === "done")) {
    status = "failed";
  } else if (keys.some((k) => k === "cancelled")) {

    status = "failed";
    step = "cancelled";
  } else {
    status = "done";
  }

  return {
    workflow: wf || "workflow",
    id: `__queue-strip-batch:${parentRunId}`,
    runId: parentRunId,
    timestamp: ts,
    status,
    ...(step ? { step } : {}),
    data: {},
  };
}

export function collapseMergedPrimariesForQueueStrip(entries: readonly TrackerEntry[]): TrackerEntry[] {
  const visible = entries.filter((e) => !isDiscardedPrepForQueueStrip(e));

  const operationMembersByParent = new Map<string, TrackerEntry[]>();
  for (const e of visible) {

    if (e.workflow === "ocr") continue;
    if (!e.parentRunId) continue;
    const list = operationMembersByParent.get(e.parentRunId) ?? [];
    list.push(e);
    operationMembersByParent.set(e.parentRunId, list);
  }

  const synthOperations: TrackerEntry[] = [];
  for (const [parentRunId, members] of operationMembersByParent) {
    synthOperations.push(rollupOperationMembersToQueueStripSynth(parentRunId, members));
  }

  const standalone: TrackerEntry[] = [];
  for (const e of visible) {
    if (e.parentRunId && operationMembersByParent.has(e.parentRunId)) continue;

    if (e.runId && operationMembersByParent.has(e.runId)) continue;
    if (isApprovedPrepForQueueStrip(e)) continue;
    standalone.push(e);
  }

  return [...standalone, ...synthOperations];
}

function collapseSidebarSurfaceInput(
  raw: TrackerEntry[],
  isExcluded: (e: TrackerEntry) => boolean,
  runtimePolicies?: WorkflowRuntimePolicyLookup,
): { entries: TrackerEntry[]; delegationSourceEntries: TrackerEntry[]; runtimePolicies?: WorkflowRuntimePolicyLookup } {
  const deduped = dedupeLatestByIdWithCarriedEmplId(raw);
  const visible = deduped.filter((e) => !isExcluded(e));
  const primaries = groupMergedTrackerEntries(visible).map((g) => g.primary);
  return {
    entries: primaries,
    delegationSourceEntries: visible,
    ...(runtimePolicies ? { runtimePolicies } : {}),
  };
}

export function countSidebarRowsFromTrackerHistory(
  raw: TrackerEntry[],
  isExcluded: (e: TrackerEntry) => boolean = () => false,
  runtimePolicies?: WorkflowRuntimePolicyLookup,
): number {
  return countTopLevelQueueSurfaceRows(
    collapseSidebarSurfaceInput(raw, isExcluded, runtimePolicies),
  );
}

export function countSidebarQueuedRowsFromTrackerHistory(
  raw: TrackerEntry[],
  isExcluded: (e: TrackerEntry) => boolean = () => false,
  runtimePolicies?: WorkflowRuntimePolicyLookup,
): number {
  return countQueuedTopLevelQueueSurfaceRows(
    collapseSidebarSurfaceInput(raw, isExcluded, runtimePolicies),
  );
}

export function sidebarCountsFromHistory(
  raw: TrackerEntry[],
  isExcluded: (e: TrackerEntry) => boolean = () => false,
  runtimePolicies?: WorkflowRuntimePolicyLookup,
) {
  return countQueueSurfaces(collapseSidebarSurfaceInput(raw, isExcluded, runtimePolicies));
}

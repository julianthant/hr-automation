import { resolveRowArchetype, type RowArchetype } from "./row-archetype.js";
import { runIdFragment, tracePrefix } from "./queue-trace-id.js";
import {
  getWorkflowRuntimePolicy,
  type WorkflowRuntimePolicyLookup,
} from "./workflow-runtime/registry.js";
import type { TrackerEntry } from "./tracker-entry.js";
import { isDelegatedOcrAwaitingApprovalEntry } from "./prep-rows.js";

export interface TrackerRowClassification {
  shape: RowArchetype;
  scope: "root" | "delegated";
}

export function classifyTrackerRow(entry: TrackerEntry): TrackerRowClassification {
  return {
    shape: resolveRowArchetype(entry),
    scope: entry.parentRunId ? "delegated" : "root",
  };
}

function isLegacyBatchAnchor(entry: TrackerEntry): boolean {
  const stamped = entry.data?.archetype;
  return stamped === "batch" && !isPreviewAnchor(entry);
}

function isOperationAnchor(entry: TrackerEntry): boolean {
  const shape = classifyTrackerRow(entry).shape;
  return shape === "operation" || isLegacyBatchAnchor(entry);
}

function isPreviewAnchor(entry: TrackerEntry): boolean {
  const classification = classifyTrackerRow(entry);
  if (classification.shape === "preview") return true;

  return entry.data?.archetype === "batch" && entry.workflow === "ocr" && entry.data?.mode === "prepare";
}

function isPrepAnchor(entry: TrackerEntry): boolean {
  if (isPreviewAnchor(entry)) return true;
  return classifyTrackerRow(entry).shape === "operation" && entry.data?.mode === "prepare";
}

function entryKey(entry: Pick<TrackerEntry, "workflow" | "id" | "runId">): string {
  return `${entry.workflow}\0${entry.id}\0${entry.runId ?? ""}`;
}

function isDiscardedPreviewRow(e: TrackerEntry): boolean {
  if (!isPrepAnchor(e)) return false;
  return e.status === "failed" && e.step === "discarded";
}

function isApprovedPreviewRow(e: TrackerEntry): boolean {
  if (!isPreviewAnchor(e)) return false;

  if (e.status === "done" && (e.step === "approved" || e.workflow === "ocr")) return true;

  return e.status === "done" && e.step === "approved";
}

function forcesOperationWhenDelegated(
  entry: TrackerEntry,
  runtimePolicies?: WorkflowRuntimePolicyLookup,
): boolean {
  return (
    getWorkflowRuntimePolicy(entry.workflow, runtimePolicies).delegation
      ?.alwaysOperationDelegatedMembers === true
  );
}

function rootPersistingParentRunIds(
  entries: TrackerEntry[],
  runtimePolicies?: WorkflowRuntimePolicyLookup,
): Set<string> {
  const runIds = new Set<string>();
  for (const entry of entries) {
    if (!isOperationAnchor(entry)) continue;
    const policy = getWorkflowRuntimePolicy(entry.workflow, runtimePolicies);
    if (policy.delegation?.rootRowPersistsThroughChildren) {
      runIds.add(runIdFor(entry));
    }
  }
  return runIds;
}

function isVisiblePreviewAnchor(e: TrackerEntry): boolean {
  return isPreviewAnchor(e) && !isDiscardedPreviewRow(e);
}

function runIdFor(entry: Pick<TrackerEntry, "id" | "runId">): string {
  return entry.runId ?? entry.id;
}

function buildSyntheticOperationParent(parentRunId: string, first: TrackerEntry): TrackerEntry {
  const memberTrace = first.data?.__traceId;
  const prefix =
    typeof memberTrace === "string" && memberTrace.length > 0 ? tracePrefix(memberTrace) : undefined;
  const tail = runIdFragment(parentRunId);
  const composedTrace = prefix && tail ? `${prefix}-${tail}` : undefined;
  return {
    workflow: first.workflow,
    timestamp: first.timestamp,
    id: `input-run-${parentRunId.slice(0, 8)}`,
    runId: parentRunId,
    status: "pending",
    data: {
      archetype: "operation",
      ...(composedTrace ? { __traceId: composedTrace } : {}),
    },
  };
}

function buildMembersByParentRunId(
  entries: TrackerEntry[],
  rootPersistingRunIds: Set<string>,
): Map<string, TrackerEntry[]> {
  const map = new Map<string, TrackerEntry[]>();
  for (const entry of entries) {
    if (!entry.parentRunId) continue;
    if ((isOperationAnchor(entry) || isVisiblePreviewAnchor(entry)) && !rootPersistingRunIds.has(entry.parentRunId)) {
      continue;
    }
    const list = map.get(entry.parentRunId) ?? [];
    list.push(entry);
    map.set(entry.parentRunId, list);
  }
  return map;
}

function uniqueFlatEntries(entries: TrackerEntry[]): TrackerEntry[] {
  const byKey = new Map<string, TrackerEntry>();
  for (const entry of entries) {
    byKey.set(entryKey(entry), entry);
  }
  return [...byKey.values()];
}

export interface TrackerPreviewSurface {
  kind: "preview";
  parentRunId: string;
  parent: TrackerEntry;
  members: TrackerEntry[];
  approvalState: "awaiting-approval" | "approved" | "discarded";
  titleOverride?: string;
}

export interface TrackerOperationOcrLink {
  runId?: string;
  sessionId?: string;
  status: string;
  step?: string;
}

export interface TrackerOperationSurface {
  kind: "operation";
  parentRunId: string;
  parent: TrackerEntry;
  members: TrackerEntry[];
  ocr?: TrackerOperationOcrLink;
  titleOverride?: string;
}

export type TrackerQueueGroupSurface =
  | TrackerPreviewSurface
  | TrackerOperationSurface;

export interface TrackerQueueSurfaces {
  groupRows: TrackerQueueGroupSurface[];
  flatEntries: TrackerEntry[];
  membersByParentRunId: Map<string, TrackerEntry[]>;
  approvalParentRunIds: Set<string>;
}

export interface BuildTrackerQueueSurfacesInput {
  entries: TrackerEntry[];
  delegationSourceEntries: TrackerEntry[];
  runtimePolicies?: WorkflowRuntimePolicyLookup;
}

function titleOverrideForAnchor(entry: TrackerEntry): string | undefined {
  const data = entry.data ?? {};
  for (const value of [
    data.pdfOriginalName,
    data.__queueRootTitle,
    data.__queueTitle,
    data.parentSubject,
    data.__name,
  ]) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function stringData(entry: TrackerEntry, key: string): string | undefined {
  const value = entry.data?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

function resolveOperationOcrLink(parent: TrackerEntry): TrackerOperationOcrLink | undefined {
  const ocrRunId = stringData(parent, "ocrRunId");
  const ocrSessionId = stringData(parent, "ocrSessionId");
  const status = stringData(parent, "ocrStatus");
  const step = stringData(parent, "ocrStep");
  if (!ocrRunId && !status) return undefined;
  return {
    ...(ocrRunId ? { runId: ocrRunId } : {}),
    ...(ocrSessionId ? { sessionId: ocrSessionId } : {}),
    status: status ?? "running",
    ...(step ? { step } : {}),
  };
}

function anchoredGroups(previewAnchors: TrackerEntry[], operationAnchors: TrackerEntry[],
  membersByParentRunId: Map<string, TrackerEntry[]>) {
  const groupRows: TrackerQueueGroupSurface[] = [];

  for (const parent of previewAnchors) {
    const parentRunId = parent.runId ?? parent.id;
    const members = membersByParentRunId.get(parentRunId) ?? [];
    groupRows.push({
      kind: "preview",
      parentRunId,
      parent,
      members,
      approvalState: isApprovedPreviewRow(parent) ? "approved" : "awaiting-approval",
    });
  }

  for (const parent of operationAnchors) {
    const parentRunId = parent.runId ?? parent.id;
    const members = membersByParentRunId.get(parentRunId) ?? [];
    const ocr = resolveOperationOcrLink(parent);
    const titleOverride = titleOverrideForAnchor(parent);
    groupRows.push({
      kind: "operation",
      parentRunId,
      parent,
      members,
      ...(ocr ? { ocr } : {}),
      ...(titleOverride ? { titleOverride } : {}),
    });
  }
  return groupRows;
}

export function buildTrackerQueueSurfaces(input: BuildTrackerQueueSurfacesInput): TrackerQueueSurfaces {
  const visibleEntries = input.entries.filter((entry) => !isDiscardedPreviewRow(entry));
  const visibleSources = input.delegationSourceEntries.filter(
    (entry) => !isDiscardedPreviewRow(entry),
  );
  const rootPersistingRunIds = rootPersistingParentRunIds(visibleSources, input.runtimePolicies);
  const membersByParentRunId = buildMembersByParentRunId(visibleSources, rootPersistingRunIds);
  const operationAnchors = visibleEntries.filter(isOperationAnchor);
  const previewAnchors = visibleEntries.filter(isVisiblePreviewAnchor);
  const operationAnchorRunIds = new Set(operationAnchors.map((entry) => entry.runId ?? entry.id));
  const previewAnchorRunIds = new Set(previewAnchors.map((entry) => entry.runId ?? entry.id));
  const anchoredParentRunIds = new Set([...operationAnchorRunIds, ...previewAnchorRunIds]);
  const approvalParentRunIds = new Set([...previewAnchorRunIds]);
  const singleChildEntries: TrackerEntry[] = [];

  const groupRows = anchoredGroups(previewAnchors, operationAnchors, membersByParentRunId);
  for (const [parentRunId, members] of membersByParentRunId) {
    if (anchoredParentRunIds.has(parentRunId)) continue;

    const [first] = members;
    if (!first) continue;
    if (members.length === 1 && !forcesOperationWhenDelegated(first, input.runtimePolicies)) {
      singleChildEntries.push(first);
      continue;
    }
    groupRows.push({
      kind: "operation",
      parentRunId,
      parent: buildSyntheticOperationParent(parentRunId, first),
      members,
    });
  }

  const groupedParentRunIds = new Set(groupRows.map((surface) => surface.parentRunId));
  const visibleFlatEntries = visibleEntries.filter((entry) => {
    if (isOperationAnchor(entry) || isVisiblePreviewAnchor(entry)) {
      return false;
    }
    if (entry.parentRunId && groupedParentRunIds.has(entry.parentRunId)) return false;
    if (entry.parentRunId && membersByParentRunId.has(entry.parentRunId)) return false;
    return true;
  });
  const flatEntries = uniqueFlatEntries([...singleChildEntries, ...visibleFlatEntries]);

  return { groupRows, flatEntries, membersByParentRunId, approvalParentRunIds };
}

export function countTopLevelQueueSurfaceRows(input: BuildTrackerQueueSurfacesInput): number {
  const { groupRows, flatEntries } = buildTrackerQueueSurfaces(input);
  return groupRows.length + flatEntries.length;
}

function isAuthRunningEntry(entry: TrackerEntry): boolean {
  return entry.status === "running" && Boolean(entry.step?.startsWith("auth:"));
}

function isQueueLikeEntry(entry: TrackerEntry): boolean {
  return (
    entry.status === "pending" ||
    entry.status === "skipped" ||
    isAuthRunningEntry(entry) ||
    isDelegatedOcrAwaitingApprovalEntry(entry)
  );
}

function surfaceIsQueued(surface: TrackerQueueGroupSurface): boolean {
  if (surface.members.length > 0) {

    return surface.members.some((m) => isQueueLikeEntry(m));
  }
  const parent = "parent" in surface ? surface.parent : undefined;
  if (parent && isQueueLikeEntry(parent)) return true;
  return false;
}

export function countQueuedTopLevelQueueSurfaceRows(input: BuildTrackerQueueSurfacesInput): number {
  return countQueueSurfaces(input).queued;
}

export function countQueueSurfaces(input: BuildTrackerQueueSurfacesInput) {
  const { groupRows, flatEntries } = buildTrackerQueueSurfaces(input);
  let queued = 0;
  for (const group of groupRows) if (surfaceIsQueued(group)) queued++;
  for (const entry of flatEntries) if (isQueueLikeEntry(entry)) queued++;
  return { total: groupRows.length + flatEntries.length, queued };
}

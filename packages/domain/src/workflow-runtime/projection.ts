import { readQueueTitle } from "../queue-title.js";
import { resolveQueueRowPresentation } from "../queue-row-presentation.js";
import type { QueueRowPresentation } from "../queue-row-presentation.js";
import { resolveQueueRowKind } from "../queue-row-kind.js";
import type { WorkflowPresentationConfig } from "../workflow-presentation/types.js";
import {
  archetypeRowTypeLabel,
  hasDelegationRole,
  resolveRowArchetype,
} from "../row-archetype.js";
import { runIdFragment, tracePrefix } from "../queue-trace-id.js";
import type { TrackerEntry } from "../tracker-entry.js";
import { rollupOperationStatus } from "../operation-status.js";
import { classifyTrackerRow } from "../queue-surfaces.js";
import type { TrackerQueueGroupSurface } from "../queue-surfaces.js";
import {
  getWorkflowRuntimePolicy,
  type WorkflowRuntimePolicyLookup,
} from "./registry.js";
import type {
  WorkflowActionDescriptor,
  WorkflowActionKind,
  WorkflowActionPolicy,
  WorkflowActionTargetDescriptor,
  WorkflowRunProjection,
  WorkflowRuntimePolicy,
  WorkflowSurfaceType,
} from "./types.js";

export interface WorkflowProjectionContext {
  workflowLabels?: ReadonlyMap<string, string> | Record<string, string>;
  policy?: WorkflowRuntimePolicy;
  runtimePolicies?: WorkflowRuntimePolicyLookup;
  resolveEntryTitle?: (entry: TrackerEntry) => string | undefined;
  resolveEntrySubtitle?: (entry: TrackerEntry) => string | undefined;
  resolveEntryStatus?: (entry: TrackerEntry) => string | undefined;
  resolveGroupTitle?: (surface: TrackerQueueGroupSurface) => string | undefined;
  resolvePresentation?: (workflowId: string) => WorkflowPresentationConfig | undefined;
}

interface ProjectionOverrides {
  surfaceType?: WorkflowSurfaceType;
  title?: string;
  subtitle?: string;
  rowTypeLabel?: string;
  actions?: WorkflowActionDescriptor[];
  operationMembers?: WorkflowRunProjection[];
  preferTraceIdSubtitle?: boolean;
}

function firstNonBlank(...values: Array<string | undefined>): string {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function workflowLabel(
  workflowId: string,
  labels: WorkflowProjectionContext["workflowLabels"],
): string {
  if (!labels) return workflowId;
  if (typeof (labels as ReadonlyMap<string, string>).get === "function") {
    return (labels as ReadonlyMap<string, string>).get(workflowId) ?? workflowId;
  }
  return (labels as Record<string, string>)[workflowId] ?? workflowId;
}

function runIdFor(entry: Pick<TrackerEntry, "id" | "runId">): string {
  return entry.runId ?? entry.id;
}

function actionTargets(entries: readonly TrackerEntry[]): WorkflowActionTargetDescriptor[] {
  return entries.map((entry) => ({
    workflowId: entry.workflow,
    id: entry.id,
    runId: runIdFor(entry),
    status: entry.status,
  }));
}

function withTargets(
  actions: readonly WorkflowActionPolicy[],
  targets: readonly WorkflowActionTargetDescriptor[],
): WorkflowActionDescriptor[] {
  return actions.map((action) => ({
    ...action,
    targets: targets.map((target) => ({ ...target })),
  }));
}

export function rowActionEnabledForStatus(
  kind: WorkflowActionKind,
  status: string | undefined,
): boolean {
  const terminal =
    status === "done" || status === "failed" || status === "skipped" || status === "cancelled";
  switch (kind) {
    case "cancel":
      return status === "running" || status === "pending";
    case "bump":
      return status === "pending";
    case "delete":
      return terminal;
    case "retry":
      return terminal;
    default:
      return false;
  }
}

function withRowTargets(
  actions: readonly WorkflowActionPolicy[],
  targets: readonly WorkflowActionTargetDescriptor[],
): WorkflowActionDescriptor[] {
  const status = targets[0]?.status;
  return actions.map((action) => ({
    ...action,
    enabled: action.enabled && rowActionEnabledForStatus(action.kind, status),
    targets: targets.map((target) => ({ ...target })),
  }));
}

function resolveEmployeeLabel(data: Record<string, string>): string {
  const directName = firstNonBlank(data.name, data.employeeName, data.searchName);
  if (directName) return directName;

  const subjectKind = data.__subjectKind;
  if (subjectKind === "person" || subjectKind === "eid" || subjectKind === "email") {
    return firstNonBlank(data.__name);
  }

  return "";
}

export function isDisplayOnlyRow(entry: TrackerEntry): boolean {
  return entry.data?.displayOnly === "true";
}

function isPrepRow(entry: TrackerEntry): boolean {
  const data = entry.data ?? {};
  const shape = classifyTrackerRow(entry).shape;
  return (shape === "preview" || (shape === "operation" && data.mode === "prepare")) && (
    data.mode === "prepare" || Boolean(data.pdfOriginalName)
  );
}

export function resolveMemberPresentation(
  entry: { id: string; data?: Record<string, string> | null },
  presentation?: WorkflowPresentationConfig,
): QueueRowPresentation | undefined {
  const delegation = presentation?.delegation;
  if (delegation?.memberTitle && delegation?.memberSubtitle) {
    return resolveQueueRowPresentation(entry, {
      preferTraceIdSubtitle: true,
      naming: { title: delegation.memberTitle, subtitle: delegation.memberSubtitle },
    });
  }
  return undefined;
}

export function resolvePrepPresentation(
  entry: { id: string; data?: Record<string, string> | null },
  presentation?: WorkflowPresentationConfig,
): QueueRowPresentation | undefined {
  const prepTitle = presentation?.delegation?.prepTitle;
  if (prepTitle) {
    return resolveQueueRowPresentation(entry, { naming: { title: prepTitle } });
  }
  return undefined;
}

function interpolateTemplate(template: string, entry: TrackerEntry): string {
  return template.replaceAll("<last4 run id>", runIdFor(entry).slice(-4));
}

function fallbackEntryTitle(entry: TrackerEntry, policy: WorkflowRuntimePolicy): string {
  const data = entry.data ?? {};
  if (
    policy.prepRow?.titleSource === "pdf-original-name" &&
    isPrepRow(entry) &&
    data.pdfOriginalName
  ) {
    return data.pdfOriginalName;
  }
  if (policy.memberRow?.titleSource === "person" && entry.parentRunId) {
    const personName = resolveEmployeeLabel(data);
    if (personName) return personName;
  }
  if (data.mode === "prepare" && data.pdfOriginalName) return data.pdfOriginalName;
  if (entry.parentRunId) {
    const personName = resolveEmployeeLabel(data);
    if (personName) return personName;
  }
  const queueTitle = readQueueTitle(data);
  if (queueTitle) return queueTitle;
  return resolveEmployeeLabel(data) || data.__name || data.__subject || entry.id;
}

function fallbackEntrySubtitle(entry: TrackerEntry, policy: WorkflowRuntimePolicy): string | undefined {
  const data = entry.data ?? {};
  if (policy.prepRow?.subtitleTemplate && isPrepRow(entry)) {
    return interpolateTemplate(policy.prepRow.subtitleTemplate, entry);
  }
  if (entry.parentRunId && policy.memberRow?.subtitle) {
    return policy.memberRow.subtitle;
  }
  if (policy.subtitleTemplate && !entry.parentRunId && !isPrepRow(entry)) {
    return interpolateTemplate(policy.subtitleTemplate, entry);
  }
  if (hasDelegationRole(entry, "dispatch")) {
    return firstNonBlank(data.__queueSubtitle, data.__queueRootTitle, data.parentSubject, data.__id, entry.id)
      || undefined;
  }
  if (data.mode === "prepare" && data.pdfOriginalName) {
    return firstNonBlank(readQueueTitle(data) ?? undefined, data.parentSubject, data.__name, data.__id, entry.id)
      || undefined;
  }
  return firstNonBlank(data.__id, data.__name, entry.id) || undefined;
}

export function entrySurfaceType(entry: TrackerEntry): WorkflowSurfaceType {
  const archetype = resolveRowArchetype(entry);
  if (archetype === "operation-member") return "single";
  return archetype;
}

function rowTypeLabelFor(surfaceType: WorkflowSurfaceType): string {
  return archetypeRowTypeLabel(surfaceType);
}

function operationGroupTitle(
  surface: TrackerQueueGroupSurface,
  context: WorkflowProjectionContext,
  policy: WorkflowRuntimePolicy,
): string {
  const overridden = firstNonBlank(context.resolveGroupTitle?.(surface), surface.titleOverride);
  if (overridden) return overridden;

  const anchor = surface.kind === "preview"
    ? surface.parent
    : surface.kind === "operation"
      ? surface.parent
      : undefined;

  const kindEntry =
    surface.kind === "operation" &&
    anchor?.id.startsWith("input-run-") &&
    surface.members[0]
      ? surface.members[0]
      : anchor ?? surface.members[0];
  if (kindEntry && resolveQueueRowKind(kindEntry) === "person") return "";

  if (anchor) {
    return context.resolveEntryTitle?.(anchor)
      ?? resolveQueueRowPresentation(anchor)?.title
      ?? fallbackEntryTitle(anchor, policy);
  }

  const first = surface.members[0];
  if (first) {
    return resolveQueueRowPresentation(first)?.title
      ?? workflowLabel(first.workflow, context.workflowLabels);
  }
  return "Batch";
}

export function buildWorkflowRunProjection(
  entry: TrackerEntry,
  context: WorkflowProjectionContext,
  overrides: ProjectionOverrides = {},
): WorkflowRunProjection {
  const policy = context.policy ?? getWorkflowRuntimePolicy(entry.workflow, context.runtimePolicies);
  const surfaceType = overrides.surfaceType ?? entrySurfaceType(entry);
  const runId = runIdFor(entry);
  const targets = actionTargets([entry]);
  const presentation = resolveQueueRowPresentation(entry, {
    preferTraceIdSubtitle: overrides.preferTraceIdSubtitle,
  });
  const effectivePresentation = context.resolvePresentation?.(entry.workflow);
  const memberPresentation = entry.parentRunId
    ? resolveMemberPresentation(entry, effectivePresentation)
    : undefined;
  const prepPresentation = isPrepRow(entry)
    ? resolvePrepPresentation(entry, effectivePresentation)
    : undefined;
  const delegationTitle = memberPresentation?.title ?? prepPresentation?.title;
  const delegationSubtitle = memberPresentation?.subtitle;
  const topLevelNaming =
    presentation && !entry.parentRunId && !isPrepRow(entry) && effectivePresentation?.naming
      ? resolveQueueRowPresentation(entry, {
          naming: effectivePresentation.naming,
          preferTraceIdSubtitle: overrides.preferTraceIdSubtitle,
        })
      : undefined;
  return {
    runId,
    workflowId: entry.workflow,
    itemId: entry.id,
    parentRunId: entry.parentRunId,
    title: overrides.title ?? delegationTitle ?? topLevelNaming?.title ?? context.resolveEntryTitle?.(entry) ?? presentation?.title ?? fallbackEntryTitle(entry, policy),
    subtitle: overrides.subtitle ?? delegationSubtitle ?? topLevelNaming?.subtitle ?? context.resolveEntrySubtitle?.(entry)
      ?? (presentation ? presentation.subtitle : fallbackEntrySubtitle(entry, policy)),
    status: context.resolveEntryStatus?.(entry) ?? entry.status,
    step: entry.step,
    surfaceType,
    rowTypeLabel: overrides.rowTypeLabel ?? rowTypeLabelFor(surfaceType),
    actions:
      overrides.actions ??
      withRowTargets(
        isDisplayOnlyRow(entry)
          ? policy.rowActions.filter((action) => action.kind === "delete")
          : policy.rowActions,
        targets,
      ),
    operationMembers: overrides.operationMembers ?? [],
  };
}

function operationSurfaceStatus(surface: Extract<TrackerQueueGroupSurface, { kind: "operation" }>): string {
  if (surface.members.length > 0) {
    return (
      rollupOperationStatus(
        surface.parent.status,
        surface.members.map((member) => member.status),
      ) || "running"
    );
  }
  if (surface.parent.status === "failed" || surface.parent.status === "done") {
    return surface.parent.status;
  }
  if (surface.ocr?.status === "failed" || surface.ocr?.status === "discarded") {
    return "failed";
  }
  if (surface.ocr?.status === "approved" || surface.ocr?.status === "done") {
    return surface.parent.status || "running";
  }
  return surface.parent.status || "running";
}

function isSyntheticOperationParent(parent: TrackerEntry | undefined): boolean {
  return parent?.id.startsWith("input-run-") ?? false;
}

function surfaceAnchorEntry(surface: TrackerQueueGroupSurface): TrackerEntry | undefined {
  switch (surface.kind) {
    case "preview":
      return surface.parent;
    case "operation":
      if (isSyntheticOperationParent(surface.parent)) {
        return surface.members[0];
      }
      return surface.parent ?? surface.members[0];
  }
}

function deriveOperationAnchorSubtitle(
  surface: TrackerQueueGroupSurface,
  anchor: TrackerEntry | undefined,
  fallback: string | undefined,
): string | undefined {
  if (surface.kind !== "operation") return fallback;
  if (
    surface.parent &&
    anchor === surface.parent &&
    !isSyntheticOperationParent(surface.parent)
  ) {
    return fallback;
  }
  const memberTrace = anchor?.data?.__traceId;
  if (typeof memberTrace !== "string" || !memberTrace) return fallback;
  const prefix = tracePrefix(memberTrace);
  const tail = runIdFragment(surface.parentRunId);
  return prefix && tail ? `${prefix}-${tail}` : fallback;
}

function computeGroupStatus(surface: TrackerQueueGroupSurface): string {
  switch (surface.kind) {
    case "preview":
      return surface.parent.status;
    case "operation":
      return operationSurfaceStatus(surface);
  }
}

function operationCoordinatorActions(
  policy: WorkflowRuntimePolicy,
  targets: readonly WorkflowActionTargetDescriptor[],
): WorkflowActionDescriptor[] {
  const allowed = policy.rowActions.filter((action) =>
    action.kind === "cancel" || action.kind === "delete"
  );
  return withRowTargets(allowed, targets);
}

export function buildProjectionFromQueueSurface(
  surface: TrackerQueueGroupSurface,
  context: WorkflowProjectionContext,
): WorkflowRunProjection {
  const surfaceType: WorkflowSurfaceType = surface.kind;
  const members = surface.members.map((member) =>
    buildWorkflowRunProjection(member, context, { surfaceType: "single" }),
  );
  const anchor = surfaceAnchorEntry(surface);
  const fallbackWorkflow = anchor?.workflow ?? "workflow";
  const policy = context.policy ?? getWorkflowRuntimePolicy(fallbackWorkflow, context.runtimePolicies);
  const status = computeGroupStatus(surface);
  const targetEntries = surface.members.length > 0
    ? surface.members
    : surface.kind === "preview"
      ? [surface.parent]
      : surface.kind === "operation"
        ? [surface.parent]
        : [];
  const rowTargetEntries = surface.kind === "preview"
    ? [surface.parent]
    : surface.kind === "operation" && surface.members.length === 0
      ? [surface.parent]
      : [];
  const groupActions = withTargets(policy.groupActions, actionTargets(targetEntries));
  const actions = surface.kind === "preview"
    ? [
        ...withRowTargets(policy.rowActions, actionTargets(rowTargetEntries)),
        ...groupActions,
      ]
    : surface.kind === "operation" && surface.members.length === 0
      ? operationCoordinatorActions(policy, actionTargets(rowTargetEntries))
    : groupActions;
  const anchorProjection = anchor
    ? buildWorkflowRunProjection(anchor, context, {
        surfaceType,
        preferTraceIdSubtitle: true,
      })
    : undefined;
  const groupParent = surface.kind === "operation" ? surface.parent : undefined;

  return {
    runId: surface.parentRunId,
    workflowId: fallbackWorkflow,
    itemId: surface.kind === "preview" ? surface.parent.id : groupParent?.id ?? surface.parentRunId,
    title: operationGroupTitle(surface, context, policy),
    subtitle: deriveOperationAnchorSubtitle(surface, anchor, anchorProjection?.subtitle),
    status,
    step: surface.kind === "preview" ? surface.parent.step : groupParent?.step,
    surfaceType,
    rowTypeLabel: rowTypeLabelFor(surfaceType),
    actions,
    operationMembers: members,
  };
}

export type QueueRowDerivedStatus =
  | "needsReview"
  | "notFound"

  | "eidFound"

  | "eidPending"

  | "awaitingApproval"

  | "dismissed"

  | "skipped";

export interface QueueRowStatusTag {
  text: string;
  title: string;
  className: string;
}

export interface StatusExtensionEntry {
  workflow: string;
  status: string;
  step?: string;
  parentRunId?: string;
  data?: Record<string, string>;
}

export interface StatusTagContext {
  isDone: boolean;
}

export interface WorkflowStatusExtensions {

  derivedStatus?: (entry: StatusExtensionEntry) => QueueRowDerivedStatus | null;

  secondaryTag?: (entry: StatusExtensionEntry, ctx: StatusTagContext) => QueueRowStatusTag | null;
}

export function isDryRunEntry(entry: { data?: Record<string, string> }): boolean {
  const v = entry.data?.dryRun;
  return v === "true" || (v as unknown) === true;
}

const REGISTRY = new Map<string, WorkflowStatusExtensions>();

export function registerWorkflowStatusExtensions(
  workflowId: string,
  extensions: WorkflowStatusExtensions,
): void {
  REGISTRY.set(workflowId, extensions);
}

export function getWorkflowStatusExtensions(
  workflowId: string,
): WorkflowStatusExtensions | undefined {
  return REGISTRY.get(workflowId);
}

export interface ResolvedQueueRowStatus {

  derivedStatus: QueueRowDerivedStatus | null;

  secondaryTag: QueueRowStatusTag | null;
}

export function resolveQueueRowStatus(
  entry: StatusExtensionEntry,
  ctx: StatusTagContext,
): ResolvedQueueRowStatus {
  const ext = REGISTRY.get(entry.workflow);
  return {
    derivedStatus: ext?.derivedStatus?.(entry) ?? null,
    secondaryTag: ext?.secondaryTag?.(entry, ctx) ?? null,
  };
}

export function __resetWorkflowStatusExtensionsForTests(): void {
  REGISTRY.clear();
}

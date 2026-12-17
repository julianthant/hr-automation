export type WorkflowSurfaceType = "single" | "preview" | "operation";

export type WorkflowActionKind =
  | "cancel"
  | "retry"
  | "delete"
  | "bump"
  | "stop-daemon";

export type WorkflowActionScope =
  | "row"
  | "group"
  | "visible-view"
  | "tree"
  | "daemon";

export type WorkflowActionSource =
  | "queue-panel"
  | "operation-view"
  | "log-panel"
  | "daemon";

export interface WorkflowActionPolicy {
  kind: WorkflowActionKind;
  scope: WorkflowActionScope;
  source: WorkflowActionSource;
  label: string;
  enabled: boolean;
  operational?: boolean;
  reason?: string;
}

export interface WorkflowActionTargetDescriptor {
  workflowId: string;
  id: string;
  runId?: string;
  date?: string;
  status?: string;
}

export interface WorkflowActionDescriptor extends WorkflowActionPolicy {
  targets: WorkflowActionTargetDescriptor[];
}

export interface WorkflowRunProjection {
  runId: string;
  workflowId: string;
  itemId: string;
  parentRunId?: string;
  title: string;
  subtitle?: string;
  status: string;
  step?: string;
  surfaceType: WorkflowSurfaceType;
  rowTypeLabel: string;
  actions: WorkflowActionDescriptor[];
  operationMembers: WorkflowRunProjection[];
}

export interface WorkflowDelegationPolicy {

  failedChildBlocksParent?: boolean;

  rootRowPersistsThroughChildren?: boolean;

  alwaysOperationDelegatedMembers?: boolean;

  alwaysOperationInputRun?: boolean;
}

export interface WorkflowPreviewPolicy {

  rowTypeLabelSuffix?: string;

  alwaysAvailable?: boolean;
}

export interface WorkflowMemberRowPolicy {

  titleSource?: "person" | "default";

  subtitle?: string;
}

export interface WorkflowPrepRowPolicy {

  titleSource?: "pdf-original-name" | "default";

  subtitleTemplate?: string;
}

export interface WorkflowRuntimePolicy {
  rowActions: WorkflowActionPolicy[];
  groupActions: WorkflowActionPolicy[];
  operationViewToolbarActions: WorkflowActionPolicy[];
  daemonActions: WorkflowActionPolicy[];

  delegation?: WorkflowDelegationPolicy;

  preview?: WorkflowPreviewPolicy;

  memberRow?: WorkflowMemberRowPolicy;

  prepRow?: WorkflowPrepRowPolicy;

  subtitleTemplate?: string;
}

import type {
  WorkflowActionKind,
  WorkflowActionScope,
  WorkflowActionSource,
} from "@hr-automation/domain/workflow-runtime/types";

export type {
  WorkflowActionKind,
  WorkflowActionScope,
  WorkflowActionSource,
} from "@hr-automation/domain/workflow-runtime/types";

export interface WorkflowActionTarget {
  workflowId: string;
  id: string;
  runId?: string;
  date?: string;
  status?: "pending" | "running";
}

export interface WorkflowActionRequest {
  action: WorkflowActionKind;
  scope: WorkflowActionScope;
  source: WorkflowActionSource;
  workflowId: string;
  targets: WorkflowActionTarget[];
  date?: string;
  parentRunId?: string;
  treeExcludeRoots?: boolean;
  ocrSessionId?: string;
  parentWorkflow?: string;
  parentItemId?: string;
  formType?: string;
  reason?: string;
}

export interface WorkflowActionTargetResult {
  id: string;
  runId?: string;
  ok: boolean;
  error?: string;
  status?: number;
  detail?: Record<string, unknown>;
}

export interface WorkflowActionResult {
  ok: boolean;
  action: WorkflowActionKind;
  scope: WorkflowActionScope;
  count: number;
  results: WorkflowActionTargetResult[];
  errors: Array<{ id: string; error: string }>;
  error?: string;
}

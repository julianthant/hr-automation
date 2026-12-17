import { DEFAULT_WORKFLOW_RUNTIME_POLICY } from "./default-policy.js";
import type { WorkflowRuntimePolicy } from "./types.js";

const POLICIES = new Map<string, WorkflowRuntimePolicy>();

export type WorkflowRuntimePolicyLookup =
  | ReadonlyMap<string, WorkflowRuntimePolicy>
  | Record<string, WorkflowRuntimePolicy | undefined>;

export function setWorkflowRuntimePolicy(workflowId: string, policy: WorkflowRuntimePolicy): void {
  POLICIES.set(workflowId, policy);
}

export function getWorkflowRuntimePolicy(
  workflowId: string,
  lookup?: WorkflowRuntimePolicyLookup,
): WorkflowRuntimePolicy {
  if (lookup) {
    if (typeof (lookup as ReadonlyMap<string, WorkflowRuntimePolicy>).get === "function") {
      return (lookup as ReadonlyMap<string, WorkflowRuntimePolicy>).get(workflowId)
        ?? POLICIES.get(workflowId)
        ?? DEFAULT_WORKFLOW_RUNTIME_POLICY;
    }
    return (lookup as Record<string, WorkflowRuntimePolicy | undefined>)[workflowId]
      ?? POLICIES.get(workflowId)
      ?? DEFAULT_WORKFLOW_RUNTIME_POLICY;
  }
  return POLICIES.get(workflowId) ?? DEFAULT_WORKFLOW_RUNTIME_POLICY;
}

export function listRegisteredWorkflowRuntimePolicyIds(): string[] {
  return [...POLICIES.keys()];
}

export function __resetWorkflowRuntimePoliciesForTests(): void {
  POLICIES.clear();
}

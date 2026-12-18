import { useCallback } from "react";
import { useRead } from "../hooks/read-resource.js";
import { useScopedState } from "../hooks/useScopedState.js";
import type { WorkflowDesignSpec } from "@hr-automation/domain/workflow-design/types";

export interface SavedDesignPaths {
  jsonPath: string;
  mdPath: string;
}

export async function readDesign(name: string, signal: AbortSignal) {
  const response = await fetch(`/api/workflow-design/${encodeURIComponent(name)}`, { signal });
  if (!response.ok) throw new Error("Workflow design unavailable");
  const body = await response.json() as { ok?: boolean; spec?: WorkflowDesignSpec | null };
  if (!body.ok || (body.spec && body.spec.workflow !== name)) throw new Error("Invalid workflow design");
  return body.spec ?? null;
}

/**
 * Fetch/save the design-intent scaffold for a workflow. The spec's `generatedAt`
 * is stamped server-side, so the client may send a placeholder. Save returns the
 * written file paths so the UI can surface them.
 */
export function useWorkflowDesign(workflowName: string | null): {
  spec: WorkflowDesignSpec | null;
  loaded: boolean;
  saving: boolean;
  save: (spec: WorkflowDesignSpec) => Promise<SavedDesignPaths | null>;
  remove: () => Promise<boolean>;
} {
  const { data: spec = null, loading, replace: setSpec } = useRead(workflowName, readDesign);
  const loaded = !!workflowName && !loading;
  const [saving, setSaving] = useScopedState(workflowName, false);

  const save = useCallback(
    async (next: WorkflowDesignSpec): Promise<SavedDesignPaths | null> => {
      if (!workflowName) return null;
      setSaving(true);
      try {
        const r = await fetch(`/api/workflow-design/${workflowName}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(next),
        });
        const b = await r.json() as { ok?: boolean; jsonPath?: string; mdPath?: string };
        if (b.ok && b.jsonPath && b.mdPath) {
          setSpec(next);
          return { jsonPath: b.jsonPath, mdPath: b.mdPath };
        }
        return null;
      } catch {
        return null;
      } finally {
        setSaving(false);
      }
    },
    [workflowName, setSaving, setSpec],
  );

  const remove = useCallback(async (): Promise<boolean> => {
    if (!workflowName) return false;
    try {
      const r = await fetch(`/api/workflow-design/${workflowName}`, { method: "DELETE" });
      const ok = r.ok;
      if (ok) setSpec(null);
      return ok;
    } catch {
      return false;
    }
  }, [workflowName, setSpec]);

  return { spec, loaded, saving, save, remove };
}

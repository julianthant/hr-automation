import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkflowMetadata } from "../../lib/workflows-context.js";
import type { WorkflowOverride } from "@hr-automation/domain/workflow-presentation/types";
import type { SchemeMeta } from "@hr-automation/domain/workflow-presentation/schemes";
import type { DisplayStep } from "@hr-automation/domain/workflow-presentation/step-display";

export type { WorkflowOverride };
export type { WorkflowMetadata };

export interface WorkflowListEntry {
  name: string;
  label: string;
  hasOverride: boolean;
}

export interface SchemeLibrary {
  title: SchemeMeta[];
  subtitle: SchemeMeta[];
  trace: SchemeMeta[];
}

export interface WorkflowPresentationDetail {
  ok: true;
  base: WorkflowMetadata;
  effective: WorkflowMetadata;
  override: WorkflowOverride | null;
  schemeLibrary: SchemeLibrary;
}

export interface PreviewSample {
  title: string;
  subtitle?: string;
  steps: DisplayStep[];
}

export interface PreviewResult {
  ok: true;
  effective: WorkflowMetadata;
  sample: PreviewSample;
}

async function fetchPreview(selected: string, override: WorkflowOverride) {
  const response = await fetch(`/api/workflow-presentation/${selected}/preview`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(override),
  });
  const result = await response.json() as PreviewResult | { ok?: false };
  return result.ok ? result : null;
}

export function useWorkflowPresentation(): {
  list: WorkflowListEntry[];
  selected: string | null;
  load: (name: string) => void;
  data: WorkflowPresentationDetail | null;
  saving: boolean;
  save: (ov: WorkflowOverride) => Promise<boolean>;
  preview: (ov: WorkflowOverride) => Promise<void>;
  previewResult: PreviewResult | null;
  revert: () => Promise<boolean>;
} {
  const [list, setList] = useState<WorkflowListEntry[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [data, setData] = useState<WorkflowPresentationDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null);

  // Refetch the workflow list (carries each workflow's `hasOverride` flag for the
  // picker dot). Called on mount AND after a successful save/revert, so the dot
  // appears/disappears immediately instead of staying stale until a page reload.
  const refreshList = useCallback(() => {
    fetch("/api/workflow-presentation")
      .then((r) => r.json())
      .then((b: { ok?: boolean; workflows?: WorkflowListEntry[] }) => {
        if (b.ok) setList(b.workflows ?? []);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshList();
  }, [refreshList]);

  const request = useRef(0);
  const load = useCallback((name: string) => {
    const generation = ++request.current;
    setSelected(name);
    setData(previous => previous?.base.name === name ? previous : null);
    fetch(`/api/workflow-presentation/${name}`)
      .then((r) => r.json())
      .then((b: WorkflowPresentationDetail | { ok?: false }) => {
        if (b.ok && generation === request.current) setData(b);
      })
      .catch(() => undefined);
  }, []);

  const preview = useCallback(async (ov: WorkflowOverride) => {
    if (!selected) return;
    const generation = request.current;
    const result = await fetchPreview(selected, ov).catch(() => null);
    if (generation === request.current) setPreviewResult(result);
  }, [selected]);

  const save = useCallback(
    async (ov: WorkflowOverride): Promise<boolean> => {
      if (!selected) return false;
      const generation = request.current;
      setSaving(true);
      try {
        const r = await fetch(`/api/workflow-presentation/${selected}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(ov),
        });
        const b = await r.json() as { ok?: boolean };
        if (b.ok) {
          if (generation === request.current) load(selected);
          refreshList();
        }
        return Boolean(b.ok);
      } catch {
        return false;
      } finally {
        setSaving(false);
      }
    },
    [selected, load, refreshList],
  );

  const revert = useCallback(async (): Promise<boolean> => {
    if (!selected) return false;
    const generation = request.current;
    try {
      const r = await fetch(`/api/workflow-presentation/${selected}`, { method: "DELETE" });
      const ok = r.ok;
      if (ok) {
        if (generation === request.current) load(selected);
        refreshList();
      }
      return ok;
    } catch {
      return false;
    }
  }, [selected, load, refreshList]);

  return { list, selected, load, data, saving, save, preview, previewResult, revert };
}

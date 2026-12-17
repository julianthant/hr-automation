import type { WorkflowMetadata } from "@hr-automation/runtime/kernel/types";
import type { NamingConfig, WorkflowOverride } from "@hr-automation/domain/workflow-presentation/types";
import { mergePresentation } from "@hr-automation/domain/workflow-presentation/resolve";
import { readOverride } from "@hr-automation/tracker/workflow-presentation/override-store";

/**
 * Pure: apply a (validated) override over base metadata. No fs.
 * Override null/undefined → base unchanged.
 */
export function applyOverride(
  meta: WorkflowMetadata,
  override: WorkflowOverride | null | undefined,
): WorkflowMetadata {
  if (!override) return meta;
  return {
    ...meta,
    label: override.label ?? meta.label,
    category: override.category ?? meta.category,
    iconName: override.iconName ?? meta.iconName,
    detailFields: override.detailFields ?? meta.detailFields,
    presets: override.presets ?? meta.presets,
    presentation: mergePresentation(meta.presentation, override.presentation),
  };
}

export function effectiveMetadata(meta: WorkflowMetadata, repoRoot: string): WorkflowMetadata {
  return applyOverride(meta, readOverride(repoRoot, meta.name));
}

export function effectiveNaming(meta: WorkflowMetadata, repoRoot: string): NamingConfig | undefined {
  return effectiveMetadata(meta, repoRoot).presentation.naming;
}

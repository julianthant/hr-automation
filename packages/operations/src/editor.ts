import { getAll, getByName } from "@hr-automation/runtime/kernel/registry";
import { SCHEME_LIBRARY } from "@hr-automation/domain/workflow-presentation/schemes";
import { resolveNaming } from "@hr-automation/domain/workflow-presentation/resolve";
import { applyStepDisplay } from "@hr-automation/domain/workflow-presentation/step-display";
import { applyOverride, effectiveMetadata } from "./workflow-presentation/effective.js";
import { deleteOverride, readOverride, writeOverride } from "@hr-automation/tracker/workflow-presentation/override-store";
import { WorkflowOverrideSchema } from "@hr-automation/tracker/workflow-presentation/schema";
import { readDesign, writeDesign, deleteDesign } from "@hr-automation/tracker/workflow-design/store";
import { readDataBank } from "@hr-automation/tracker/workflow-design/data-bank-store";
import { WorkflowDesignSchema } from "@hr-automation/tracker/workflow-design/schema";

export function workflowEditor(root = process.cwd(), resolveIndex?: (path: string) => string) {
  return {
    getAll, getByName,
    schema: WorkflowDesignSchema,
    overrideSchema: WorkflowOverrideSchema,
    schemes: SCHEME_LIBRARY,
    metadata: (meta: Parameters<typeof effectiveMetadata>[0]) => effectiveMetadata(meta, root),
    preview(meta: Parameters<typeof applyOverride>[0], override: Parameters<typeof applyOverride>[1], data: Record<string, string>) {
      const effective = applyOverride(meta, override);
      const { title, subtitle } = resolveNaming(data, effective.presentation.naming ?? {});
      const steps = applyStepDisplay([...meta.steps], effective.presentation.steps);
      return { effective, sample: { title, subtitle, steps } };
    },
    readOverride: readOverride.bind(null, root),
    writeOverride: writeOverride.bind(null, root),
    deleteOverride: deleteOverride.bind(null, root),
    readDesign: readDesign.bind(null, root),
    writeDesign: writeDesign.bind(null, root),
    deleteDesign: deleteDesign.bind(null, root),
    bank: () => readDataBank(root, resolveIndex),
  };
}

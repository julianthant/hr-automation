import { getAll, getByName } from "@hr-automation/runtime/kernel/registry";
import { SCHEME_LIBRARY } from "@hr-automation/domain/workflow-presentation/schemes";
import { resolveNaming } from "@hr-automation/domain/workflow-presentation/resolve";
import { applyStepDisplay } from "../../domain/workflow-presentation/step-display.js";
import { applyOverride, effectiveMetadata } from "../workflow-presentation/effective.js";
import { deleteOverride, readOverride, writeOverride } from "../workflow-presentation/override-store.js";
import { WorkflowOverrideSchema } from "../workflow-presentation/schema.js";
import { readDesign, writeDesign, deleteDesign } from "../workflow-design/store.js";
import { readDataBank } from "../workflow-design/data-bank-store.js";
import { WorkflowDesignSchema } from "../workflow-design/schema.js";

export function workflowEditor(root = process.cwd()) {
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
    bank: () => readDataBank(root),
  };
}

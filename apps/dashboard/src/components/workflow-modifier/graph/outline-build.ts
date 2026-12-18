import { overrideToGraph } from "./graph-build.js";
import { NODE_STEP, NODE_DELEGATION_COORDINATOR, NODE_PREP, NODE_MEMBER, type StepGraphNode } from "./graph-types.js";
import type { WorkflowMetadata, WorkflowOverride } from "../useWorkflowPresentation.js";
import type { LaneOpsModel } from "./lane-build.js";

export interface OutlineEntry {
  id: string;
  label: string;
  num?: number;
  meta?: string;
}

export interface OutlineModel {
  steps: OutlineEntry[];
  delegation: OutlineEntry[];
  laneIds: string[];
  stepCount: number;
  totalOps: number;
  systemCount: number;
}

const EMPTY: OutlineModel = { steps: [], delegation: [], laneIds: [], stepCount: 0, totalOps: 0, systemCount: 0 };

export function buildOutlineModel(
  base: WorkflowMetadata | null | undefined,
  draft: WorkflowOverride,
  workflowName: string,
  laneOps: LaneOpsModel,
): OutlineModel {
  if (!base) return EMPTY;
  const projected = overrideToGraph(base, draft, workflowName);

  const steps: OutlineEntry[] = projected.nodes
    .filter((n): n is StepGraphNode => n.type === NODE_STEP)
    .sort((a, b) => a.data.stepIndex - b.data.stepIndex)
    .map((n) => ({
      id: n.id,
      label: n.data.label,
      num: n.data.stepIndex + 1,
      meta: String((laneOps.byStep[n.data.step] ?? []).length),
    }));
  for (const ex of laneOps.extraLanes) {
    steps.push({ id: ex.id, label: ex.label, meta: String(ex.ops.length) });
  }

  const delegation: OutlineEntry[] = [];
  for (const n of projected.nodes) {
    if (n.type === NODE_DELEGATION_COORDINATOR) delegation.push({ id: n.id, label: "Coordinator" });
    else if (n.type === NODE_PREP) delegation.push({ id: n.id, label: "OCR prep" });
    else if (n.type === NODE_MEMBER) delegation.push({ id: n.id, label: "Member" });
  }

  const systems = new Set<string>();
  let totalOps = 0;
  for (const ops of Object.values(laneOps.byStep)) {
    totalOps += ops.length;
    for (const o of ops) if (o.system) systems.add(o.system);
  }
  for (const ex of laneOps.extraLanes) {
    totalOps += ex.ops.length;
    for (const o of ex.ops) if (o.system) systems.add(o.system);
  }

  return {
    steps,
    delegation,
    laneIds: steps.map((s) => s.id),
    stepCount: steps.length,
    totalOps,
    systemCount: systems.size,
  };
}

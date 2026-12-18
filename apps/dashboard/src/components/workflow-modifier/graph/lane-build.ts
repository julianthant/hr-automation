import type { WorkflowDataBank, DataBankOperation } from "@hr-automation/domain/workflow-design/data-bank";
import { stepNodeId, opsLaneNodeId } from "./graph-build.js";
import { EDGE_DATAFLOW, type ActionNodeData, type GraphEdge } from "./graph-types.js";

function toLaneOp(op: DataBankOperation): ActionNodeData {
  return {
    opId: op.id,
    kind: op.kind,
    system: op.system,
    label: op.label,
    selectorFqn: op.selectorFqn,
    role: op.role,
    accessibleName: op.accessibleName,
    inputVar: op.inputVar,
    outputVar: op.outputVar,
    url: op.url,
    note: op.note,
  };
}

export interface ExtraLane {
  id: string;
  step: string;
  label: string;
  ops: ActionNodeData[];
  note?: string;
  sourceRef?: string;
}

export interface LaneOpsModel {
  byStep: Record<string, ActionNodeData[]>;
  extraLanes: ExtraLane[];
}

export function groupLaneOps(
  bank: WorkflowDataBank | undefined,
  baseStepOrder: string[],
): LaneOpsModel {
  const byStep: Record<string, ActionNodeData[]> = {};
  const extraLanes: ExtraLane[] = [];
  if (!bank) return { byStep, extraLanes };

  const known = new Set(baseStepOrder);
  for (const step of bank.steps) {
    const ops = step.operations.map(toLaneOp);
    if (known.has(step.step)) {
      byStep[step.step] = [...(byStep[step.step] ?? []), ...ops];
    } else {
      extraLanes.push({
        id: opsLaneNodeId(step.step),
        step: step.step,
        label: step.label,
        ops,
        note: step.note,
        sourceRef: step.sourceRef,
      });
    }
  }
  return { byStep, extraLanes };
}

export interface OrderedLane {
  nodeId: string;
  ops: ReadonlyArray<{ inputVar?: string; outputVar?: string }>;
}

function varKey(v: string | undefined): string | null {
  if (!v) return null;
  const inner = v.replace(/[{}]/g, "").split("|")[0]?.trim().toLowerCase();
  return inner || null;
}

export function buildDataFlowEdges(lanes: OrderedLane[]): GraphEdge[] {
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();

  for (const [i, producer] of lanes.entries()) {
    const produced = new Set<string>();
    for (const op of producer.ops) {
      const k = varKey(op.outputVar);
      if (k) produced.add(k);
    }
    if (produced.size === 0) continue;

    for (let j = i + 1; j < lanes.length; j++) {
      const consumer = lanes[j];
      if (!consumer) continue;
      const consumedHere = new Set<string>();
      for (const op of consumer.ops) {
        const k = varKey(op.inputVar);
        if (k && produced.has(k)) consumedHere.add(k);
      }
      for (const k of consumedHere) {
        const id = `flow:${producer.nodeId}->${consumer.nodeId}:${k}`;
        if (seen.has(id)) continue;
        seen.add(id);
        edges.push({
          id,
          source: producer.nodeId,
          target: consumer.nodeId,
          sourceHandle: "out",
          targetHandle: "in",
          type: EDGE_DATAFLOW,
          label: `{${k}}`,
        });
      }
    }
  }
  return edges;
}

export { stepNodeId };

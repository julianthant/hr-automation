import type { Node, Edge } from "@xyflow/react";
import type {
  NamingPartTitle,
  NamingPartSubtitle,
  NamingPartTrace,
  StepDisplayRule,
} from "@hr-automation/domain/workflow-presentation/types";
import type { DataBankOpKind } from "@hr-automation/domain/workflow-design/data-bank";

export const NODE_ROW = "rowNode";
export const NODE_STEP = "stepNode";
export const NODE_DELEGATION_COORDINATOR = "delegationCoordinatorNode";
export const NODE_PREP = "prepNode";
export const NODE_MEMBER = "memberNode";
export const NODE_ACTION = "actionNode";
export const NODE_CUSTOM = "customNode";
export const NODE_NOTE = "noteNode";
export const NODE_GROUP = "groupNode";
export const NODE_OPS_LANE = "opsLaneNode";

export type IntentNodeKind = typeof NODE_CUSTOM | typeof NODE_NOTE | typeof NODE_GROUP;

export const EDGE_SEQUENCE = "sequenceEdge";
export const EDGE_DELEGATION = "delegationEdge";
export const EDGE_FOLD = "foldEdge";
export const EDGE_CUSTOM = "customEdge";
export const EDGE_DATAFLOW = "dataFlowEdge";

export type GraphEdgeType =
  | typeof EDGE_SEQUENCE
  | typeof EDGE_DELEGATION
  | typeof EDGE_FOLD
  | typeof EDGE_CUSTOM
  | typeof EDGE_DATAFLOW;

export type SampleVars = Record<string, string>;

export type RowNodeData = {
  workflowLabel: string;
  title: NamingPartTitle;
  subtitle: NamingPartSubtitle;
  trace: NamingPartTrace;
  titleOverride?: NamingPartTitle;
  subtitleOverride?: NamingPartSubtitle;
  traceOverride?: NamingPartTrace;
  sampleVars: SampleVars;
};

export type StepNodeData = {
  step: string;
  stepIndex: number;
  label: string;
  hidden: boolean;
  foldInto?: string;
  foldedSteps: string[];
  overrideRule?: StepDisplayRule;
  ops?: ActionNodeData[];
  addedOps?: AddedLaneOp[];
  bankNote?: string;
  bankSourceRef?: string;
};

export type DelegationCoordinatorNodeData = {
  workflowLabel: string;
  coordinatorLabelSuffix?: string;
  suffixOverridden: boolean;
};

export type PrepNodeData = {
  prepTitle: NamingPartTitle;
  prepTitleOverride?: NamingPartTitle;
  sampleVars: SampleVars;
};

export type MemberNodeData = {
  memberTitle: NamingPartTitle;
  memberSubtitle: NamingPartSubtitle;
  memberTitleOverride?: NamingPartTitle;
  memberSubtitleOverride?: NamingPartSubtitle;
  sampleVars: SampleVars;
};

export type ActionNodeData = {
  opId: string;
  kind: DataBankOpKind;
  system: string;
  label: string;
  selectorFqn?: string;
  role?: string;
  accessibleName?: string;
  inputVar?: string;
  outputVar?: string;
  url?: string;
  note?: string;
};

export type AddedLaneOp = ActionNodeData & { addedId: string };

export type OpsLaneNodeData = {
  step: string;
  label: string;
  ops: ActionNodeData[];
  bankNote?: string;
  bankSourceRef?: string;
};

export type CustomNodeData = {
  label?: string;
  description?: string;
  look?: string;
  behavior?: string;
  references?: string[];
  exampleData?: Record<string, string>;
};

export type NoteNodeData = {
  text: string;
};

export type GroupNodeData = {
  label: string;
};

export type RowGraphNode = Node<RowNodeData, typeof NODE_ROW>;
export type StepGraphNode = Node<StepNodeData, typeof NODE_STEP>;
export type DelegationCoordinatorGraphNode = Node<
  DelegationCoordinatorNodeData,
  typeof NODE_DELEGATION_COORDINATOR
>;
export type PrepGraphNode = Node<PrepNodeData, typeof NODE_PREP>;
export type MemberGraphNode = Node<MemberNodeData, typeof NODE_MEMBER>;
export type ActionGraphNode = Node<ActionNodeData, typeof NODE_ACTION>;
export type OpsLaneGraphNode = Node<OpsLaneNodeData, typeof NODE_OPS_LANE>;
export type CustomGraphNode = Node<CustomNodeData, typeof NODE_CUSTOM>;
export type NoteGraphNode = Node<NoteNodeData, typeof NODE_NOTE>;
export type GroupGraphNode = Node<GroupNodeData, typeof NODE_GROUP>;

export type GraphNode =
  | RowGraphNode
  | StepGraphNode
  | DelegationCoordinatorGraphNode
  | PrepGraphNode
  | MemberGraphNode
  | ActionGraphNode
  | OpsLaneGraphNode
  | CustomGraphNode
  | NoteGraphNode
  | GroupGraphNode;

export type GraphEdge = Edge;

export interface GraphModel {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

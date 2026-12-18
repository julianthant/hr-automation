export type DesignNodeType =
  | "row"
  | "step"
  | "delegationCoordinator"
  | "prep"
  | "member"
  | "action"
  | "custom"
  | "note"
  | "group";

export interface DesignNodePosition {
  x: number;
  y: number;
}

export interface DesignNodeIntent {
  label?: string;
  description?: string;
  look?: string;
  behavior?: string;
  references?: string[];
  exampleData?: Record<string, string>;
}

export interface DesignActionOp {
  opId: string;
  kind: string;
  system: string;
  label: string;
  selectorFqn?: string;
  role?: string;
  accessibleName?: string;
  inputVar?: string;
  outputVar?: string;
  url?: string;
  note?: string;
}

export interface DesignNode {
  id: string;
  type: DesignNodeType;
  position: DesignNodePosition;
  config?: Record<string, unknown>;
  intent?: DesignNodeIntent;
  action?: DesignActionOp;
  parentGroup?: string;
}

export interface DesignEdge {
  id: string;
  source: string;
  target: string;
  type: "sequence" | "delegation" | "fold" | "custom";
  label?: string;
}

export interface DesignStyleIntent {
  density?: "compact" | "comfortable";
  accent?: string;
  notes?: string;
}

export interface WorkflowDesignSpec {
  schemaVersion: 1;
  workflow: string;
  generatedAt: string;
  summary?: string;
  canvas?: { zoom: number; x: number; y: number };
  nodes: DesignNode[];
  edges: DesignEdge[];
  style?: DesignStyleIntent;
  notes?: string[];
}

export const DESIGN_SCHEMA_VERSION = 1 as const;

export const INTENT_NODE_TYPES: ReadonlySet<DesignNodeType> = new Set<DesignNodeType>([
  "custom",
  "note",
  "group",
]);

export function isIntentNodeType(type: DesignNodeType): boolean {
  return INTENT_NODE_TYPES.has(type);
}

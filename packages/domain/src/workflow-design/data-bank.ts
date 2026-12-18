export type DataBankOpKind =
  | "navigate"
  | "click"
  | "fill"
  | "select"
  | "upload"
  | "scrape"
  | "wait"
  | "assert"
  | "control";

export const DATA_BANK_OP_KINDS: readonly DataBankOpKind[] = [
  "navigate",
  "click",
  "fill",
  "select",
  "upload",
  "scrape",
  "wait",
  "assert",
  "control",
] as const;

export interface DataBankOperation {
  id: string;
  kind: DataBankOpKind;
  system: string;
  label: string;
  summary?: string;

  selectorFqn?: string;
  role?: string;
  accessibleName?: string;

  inputVar?: string;
  outputVar?: string;
  url?: string;
  literalValue?: string;

  sourceRef?: string;
  verified?: string;
  tags?: string[];
  note?: string;
}

export interface DataBankStep {
  step: string;
  label: string;
  system?: string;
  sourceRef?: string;
  operations: DataBankOperation[];
  note?: string;
}

export interface WorkflowDataBank {
  workflow: string;
  systems: string[];
  steps: DataBankStep[];
  notes?: string[];
}

export interface SystemCatalog {
  system: string;
  label: string;
  operations: DataBankOperation[];
}

export interface DataBank {
  schemaVersion: 1;
  generatedAt: string;
  systems: SystemCatalog[];
  workflows: WorkflowDataBank[];
}

export const DATA_BANK_SCHEMA_VERSION = 1 as const;

export function dataBankOpId(system: string, target: string, kind: DataBankOpKind): string {
  return `${system.toLowerCase()}.${target}#${kind}`;
}

export function systemLabel(system: string, overrides?: Record<string, string>): string {
  if (overrides?.[system]) return overrides[system];
  return system
    .split("-")
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export function mergeSystemOperations(
  operations: DataBankOperation[],
  opts?: { systemOrder?: string[]; labelOverrides?: Record<string, string> },
): SystemCatalog[] {
  const order = opts?.systemOrder ?? [];
  const byId = new Map<string, DataBankOperation>();
  for (const op of operations) {
    const prev = byId.get(op.id);
    byId.set(op.id, prev ? mergeOp(prev, op) : op);
  }

  const bySystem = new Map<string, DataBankOperation[]>();
  for (const op of byId.values()) {
    const list = bySystem.get(op.system) ?? [];
    list.push(op);
    bySystem.set(op.system, list);
  }

  const rank = (s: string): number => {
    const i = order.indexOf(s);
    return i === -1 ? order.length : i;
  };

  return [...bySystem.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([system, ops]) => ({
      system,
      label: systemLabel(system, opts?.labelOverrides),
      operations: ops.sort((a, b) => a.id.localeCompare(b.id)),
    }));
}

function mergeOp(prev: DataBankOperation, next: DataBankOperation): DataBankOperation {
  const tags = prev.tags || next.tags ? [...new Set([...(prev.tags ?? []), ...(next.tags ?? [])])] : undefined;
  return {
    ...next,
    ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v !== undefined && v !== "")),
    ...(tags ? { tags } : {}),
  };
}

export function genericizeOperation(op: DataBankOperation): DataBankOperation {
  const { inputVar: _i, outputVar: _o, literalValue: _l, ...generic } = op;
  return generic;
}

export function assembleDataBank(opts: {
  generatedAt: string;
  systemOps: DataBankOperation[];
  workflows: WorkflowDataBank[];
  systemOrder?: string[];
  labelOverrides?: Record<string, string>;
}): DataBank {
  const workflowOps = opts.workflows
    .flatMap((w) => w.steps.flatMap((s) => s.operations))
    .map(genericizeOperation);
  const systems = mergeSystemOperations([...opts.systemOps, ...workflowOps], {
    systemOrder: opts.systemOrder,
    labelOverrides: opts.labelOverrides,
  });
  const workflows = [...opts.workflows].sort((a, b) => a.workflow.localeCompare(b.workflow));
  return { schemaVersion: DATA_BANK_SCHEMA_VERSION, generatedAt: opts.generatedAt, systems, workflows };
}

export function findOrphanOperationIds(bank: DataBank): string[] {
  const known = new Set(bank.systems.flatMap((s) => s.operations.map((o) => o.id)));
  const referenced = new Set(bank.workflows.flatMap((w) => w.steps.flatMap((s) => s.operations.map((o) => o.id))));
  return [...referenced].filter((id) => !known.has(id)).sort();
}

import type { DataBank, DataBankOperation, DataBankOpKind, SystemCatalog } from "@hr-automation/domain/workflow-design/data-bank";
import { DATA_BANK_OP_KINDS } from "@hr-automation/domain/workflow-design/data-bank";
import { opKindVisual } from "./op-kind-visuals.js";

export type PaletteView = "system" | "action";

export interface PaletteGroup {
  id: string;
  label: string;
  ops: DataBankOperation[];
}

export interface PaletteFilter {
  view: PaletteView;
  query: string;
  kinds: readonly DataBankOpKind[];
}

function opHaystack(op: DataBankOperation): string {
  return [op.label, op.summary, op.selectorFqn, op.role, op.accessibleName, op.kind, op.system, ...(op.tags ?? [])]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function matchesQuery(op: DataBankOperation, tokens: string[]): boolean {
  if (!tokens.length) return true;
  const hay = opHaystack(op);
  return tokens.every((t) => hay.includes(t));
}

export function buildPaletteGroups(systems: SystemCatalog[], filter: PaletteFilter): PaletteGroup[] {
  const tokens = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kindSet = new Set(filter.kinds);
  const keep = (op: DataBankOperation): boolean =>
    matchesQuery(op, tokens) && (kindSet.size === 0 || kindSet.has(op.kind));

  if (filter.view === "system") {
    const out: PaletteGroup[] = [];
    for (const cat of systems) {
      const ops = cat.operations.filter(keep);
      if (ops.length) out.push({ id: cat.system, label: cat.label, ops });
    }
    return out;
  }

  const byKind = new Map<DataBankOpKind, DataBankOperation[]>();
  for (const cat of systems) {
    for (const op of cat.operations) {
      if (!keep(op)) continue;
      const list = byKind.get(op.kind) ?? [];
      list.push(op);
      byKind.set(op.kind, list);
    }
  }
  const out: PaletteGroup[] = [];
  for (const kind of DATA_BANK_OP_KINDS) {
    const ops = byKind.get(kind);
    if (ops?.length) {
      out.push({ id: kind, label: opKindVisual(kind).verb, ops: ops.sort((a, b) => a.id.localeCompare(b.id)) });
    }
  }
  return out;
}

export function paletteOpCount(bank: DataBank | null): number {
  return bank ? bank.systems.reduce((n, s) => n + s.operations.length, 0) : 0;
}

export function availableKinds(systems: SystemCatalog[]): DataBankOpKind[] {
  const present = new Set<DataBankOpKind>();
  for (const cat of systems) for (const op of cat.operations) present.add(op.kind);
  return DATA_BANK_OP_KINDS.filter((k) => present.has(k));
}

export function resolveRecentOps(systems: SystemCatalog[], recentIds: readonly string[]): DataBankOperation[] {
  const byId = new Map<string, DataBankOperation>();
  for (const cat of systems) for (const op of cat.operations) byId.set(op.id, op);
  const out: DataBankOperation[] = [];
  for (const id of recentIds) {
    const op = byId.get(id);
    if (op) out.push(op);
  }
  return out;
}

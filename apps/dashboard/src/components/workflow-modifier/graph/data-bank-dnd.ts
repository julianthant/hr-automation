import type { DataBankOperation } from "@hr-automation/domain/workflow-design/data-bank";
import type { ActionNodeData } from "./graph-types.js";

export const DATA_BANK_DRAG_MIME = "application/x-databank-op";

export function serializeOpDrag(op: DataBankOperation): string {
  return JSON.stringify(op);
}

export function parseOpDragPayload(text: string | null | undefined): DataBankOperation | null {
  if (!text) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const o = parsed as Partial<DataBankOperation>;
  if (
    typeof o.id === "string" &&
    typeof o.kind === "string" &&
    typeof o.system === "string" &&
    typeof o.label === "string"
  ) {
    return o as DataBankOperation;
  }
  return null;
}

export function opToActionData(op: DataBankOperation): ActionNodeData {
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

import type { WorkflowDataBank, DataBankOperation } from "./data-bank.js";

export type DryRunOpEffect =
  | "gate"
  | "skip";

export type DryRunStepEffect =
  | "gate"
  | "skip"
  | "partial";

export interface DryRunStepDiff {
  step: string;
  effect: DryRunStepEffect;
  opEffects: Record<string, DryRunOpEffect>;
  reason?: string;
}

export interface WorkflowDryRunDiff {
  hasDryRun: boolean;
  boundary?: string;
  steps: Record<string, DryRunStepDiff>;
  gateStep?: string;
}

const DRY_RUN = /dry[\s-]?run/i;

function isGateOp(op: DataBankOperation): boolean {
  return op.kind === "control" && DRY_RUN.test(op.id);
}

function isSkipOp(op: DataBankOperation): boolean {
  const note = op.note ?? "";
  if (!DRY_RUN.test(note)) return false;
  return (
    /!\s*dry[\s-]?run/i.test(note) ||
    /\blive runs?\b[^.]*\bonly\b/i.test(note) ||
    /\bonly\b[^.]*\blive runs?\b/i.test(note) ||
    /dry[\s-]?run terminal exits before this/i.test(note) ||
    /\bskip(?:s|ped)?\b[^.]*\bif dry[\s-]?run/i.test(note) ||
    /\bon dry[\s-]?run\b[^.]*\bskip(?:s|ped)?\b/i.test(note)
  );
}

function stepNoteSaysSkip(note: string | undefined): boolean {
  if (!note || !DRY_RUN.test(note)) return false;
  return (
    /\bskipped\b[^.]*\bon\b[^.]*dry[\s-]?run/i.test(note) ||
    /\bon dry[\s-]?run\b[^.]*\bskip(?:s|ped)?\b/i.test(note)
  );
}

function scanBoundary(notes: string[] | undefined): { boundary?: string; negative: boolean } {
  let negative = false;
  for (const n of notes ?? []) {
    if (/^\s*no\s+dry[\s-]?run\s+boundary/i.test(n)) {
      negative = true;
      continue;
    }
    const m = n.match(/^\s*dry[\s-]?run\s+boundary\s*[:\-—]?\s*(.*)$/is);
    if (m) return { boundary: (m[1]?.trim() || n.trim()), negative };
  }
  return { negative };
}

export function deriveWorkflowDryRunDiff(bank: WorkflowDataBank | undefined): WorkflowDryRunDiff {
  if (!bank) return { hasDryRun: false, steps: {} };

  const steps: Record<string, DryRunStepDiff> = {};
  let gateStep: string | undefined;

  for (const step of bank.steps) {
    const opEffects: Record<string, DryRunOpEffect> = {};
    let hasGate = false;
    let gateReason: string | undefined;

    for (const op of step.operations) {
      if (isGateOp(op)) {
        opEffects[op.id] = "gate";
        hasGate = true;
        gateReason ??= op.summary ?? op.label;
      } else if (isSkipOp(op) && opEffects[op.id] !== "gate") {
        opEffects[op.id] = "skip";
      }
    }

    const hasSkipOp = Object.values(opEffects).some((e) => e === "skip");
    let effect: DryRunStepEffect | undefined;
    let reason: string | undefined;

    if (hasGate) {
      effect = "gate";
      reason = gateReason ?? step.note;
      gateStep ??= step.step;
    } else if (stepNoteSaysSkip(step.note)) {
      effect = "skip";
      reason = step.note;
    } else if (hasSkipOp) {
      effect = "partial";
      reason = step.note;
    }

    if (effect) steps[step.step] = { step: step.step, effect, opEffects, reason };
  }

  const { boundary, negative } = scanBoundary(bank.notes);
  const hasSignal = Object.keys(steps).length > 0 || boundary !== undefined;
  const hasDryRun = hasSignal && !(negative && Object.keys(steps).length === 0);

  return { hasDryRun, boundary, steps, gateStep };
}

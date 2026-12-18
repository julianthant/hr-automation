import type { StepDisplayConfig } from "./types.js";

export interface DisplayStep {
  step: string;
  label: string;
  foldedSteps: string[];
}

export function formatStepLabel(step: string): string {
  return step
    .split(/[:_-]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(step.includes(":") ? ": " : " ");
}

export function applyStepDisplay(
  steps: string[],
  config?: StepDisplayConfig,
  formatLabel: (step: string) => string = formatStepLabel,
): DisplayStep[] {
  const rules = new Map((config?.rules ?? []).map((r) => [r.step, r]));

  let ordered = steps;
  if (config?.order && config.order.length) {
    const listed = config.order.filter((s) => steps.includes(s));
    const rest = steps.filter((s) => !listed.includes(s));
    ordered = [...listed, ...rest];
  }

  const foldTargets = new Map<string, string[]>();
  for (const s of ordered) {
    const r = rules.get(s);
    if (r?.foldInto) {
      const arr = foldTargets.get(r.foldInto) ?? [];
      arr.push(s);
      foldTargets.set(r.foldInto, arr);
    }
  }

  const out: DisplayStep[] = [];
  for (const s of ordered) {
    const r = rules.get(s);
    if (r?.hidden) continue;
    if (r?.foldInto) continue;
    out.push({ step: s, label: r?.label ?? formatLabel(s), foldedSteps: foldTargets.get(s) ?? [] });
  }
  return out;
}

import { createContext, useContext } from "react";
import type { DryRunStepDiff } from "@hr-automation/domain/workflow-design/dry-run-diff";

export interface LaneDryRun {
  on: boolean;
  forStep: (step: string) => DryRunStepDiff | undefined;
}

export interface LaneInteraction {
  isCollapsed: (id: string) => boolean;
  toggleCollapsed: (id: string) => void;
  focusedId: string | null;
  dryRun: LaneDryRun;
  removeAddedOp: (step: string, addedId: string) => void;
  dropTargetStep: string | null;
}

const NOOP: LaneInteraction = {
  isCollapsed: () => false,
  toggleCollapsed: () => {},
  focusedId: null,
  dryRun: { on: false, forStep: () => undefined },
  removeAddedOp: () => {},
  dropTargetStep: null,
};

export const LaneInteractionContext = createContext<LaneInteraction>(NOOP);

export function useLaneInteraction(): LaneInteraction {
  return useContext(LaneInteractionContext);
}

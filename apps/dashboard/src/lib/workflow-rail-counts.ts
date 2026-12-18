export interface BuildWorkflowRailEntryCountsInput {
  wfCounts: Record<string, number>;
  activeWorkflow: string;
  activeEntriesKey: string;
  activeQueuePanelTopLevelCount: number;
}

export function buildWorkflowRailEntryCounts(
  input: BuildWorkflowRailEntryCountsInput,
): Record<string, number> {
  void input.activeWorkflow;
  void input.activeEntriesKey;
  void input.activeQueuePanelTopLevelCount;
  return { ...input.wfCounts };
}

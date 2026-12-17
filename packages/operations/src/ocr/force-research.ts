import { buildOcrTriggerHandler } from "./trigger-handler.js";

// ─── POST /api/ocr/force-research ────────────────────────────

export interface ForceResearchInput {
  sessionId: string;
  runId: string;
  recordIndices: number[];
}
export interface ForceResearchResponse {
  kind: "completed" | "invalid";
  value: { ok: boolean; error?: string };
}
export interface ForceResearchHandlerOpts {
  trackerDir?: string;
  triggerForceResearch?: (input: ForceResearchInput) => Promise<void>;
}
export function buildOcrForceResearchHandler(opts: ForceResearchHandlerOpts = {}) {
  const handler = buildOcrTriggerHandler<ForceResearchInput, void, ForceResearchResponse["value"]>({
    validate: (input) =>
      !input.sessionId || !input.runId || !Array.isArray(input.recordIndices)
        ? "Missing fields"
        : null,
    ...(opts.triggerForceResearch ? { override: (input) => opts.triggerForceResearch!(input) } : {}),
    run: async (input) => {
      const { runForceResearch } = await import("@hr-automation/workflows/ocr/force-research");
      await runForceResearch(input, opts.trackerDir);
    },
    onSuccess: () => ({ ok: true }),
    onError: (error) => ({ ok: false, error }),
  });
  return (input: ForceResearchInput): Promise<ForceResearchResponse> =>
    handler(input) as Promise<ForceResearchResponse>;
}

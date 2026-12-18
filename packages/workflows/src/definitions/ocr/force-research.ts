import { loadPersonLookup } from "../../catalog.js";
import { emitTrackerRow, dateLocal } from "@hr-automation/tracker/jsonl";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { type ChildOutcome, type WatchChildRunsOpts } from "@hr-automation/runtime/watch-child-runs";
import { fanOutAndWatch } from "@hr-automation/services/ocr/fan-out";
import { emitOcrReviewSnapshot } from "@hr-automation/services/ocr/review-snapshot";
import { getFormSpec } from "../../forms/registry.js";
import {
  patchOcrRecordFromEidLookupOutcome,
  patchOcrRecordUnresolved,
} from "@hr-automation/services/ocr/eid-lookup-results";
import { readQueueTitle } from "@hr-automation/domain/queue-title";
const WORKFLOW = "ocr";

export interface ForceResearchInput {
  sessionId: string;
  runId: string;
  recordIndices: number[];
}

export interface ForceResearchOpts {
  trackerDir?: string;
  _watchChildRunsOverride?: (opts: WatchChildRunsOpts) => Promise<ChildOutcome[]>;
  _enqueueOverride?: (itemIds: string[], inputs: unknown[]) => Promise<void>;
}

export async function runForceResearch(input: ForceResearchInput, trackerDirOrOpts?: string | ForceResearchOpts): Promise<void> {
  const opts: ForceResearchOpts = typeof trackerDirOrOpts === "string"
    ? { trackerDir: trackerDirOrOpts }
    : (trackerDirOrOpts ?? {});
  const trackerDir = opts.trackerDir;

  const date = dateLocal();
  const latest = findLatestEntryForPredicate({
    workflow: WORKFLOW,
    trackerDir,
    lookbackDays: 7,
    predicate: (e) => e.id === input.sessionId && e.runId === input.runId,
  });
  if (!latest) throw new Error("OCR row not found in JSONL");
  const formType = latest.data?.formType;
  if (!formType) throw new Error("formType missing on OCR row");
  if (formType === "verify") {
    throw new Error(
      'force-research does not apply to verify rows — use verify-relookup (per-check ↻) instead',
    );
  }
  if (formType === "i9") {
    throw new Error(
      "force-research does not apply to i9 rows — re-upload or re-OCR the PDF instead",
    );
  }
  const spec = getFormSpec(formType);
  if (!spec) throw new Error(`Unknown formType "${formType}"`);

  const records = JSON.parse((latest.data?.records as unknown as string) ?? "[]") as unknown[];
  const itemIds: string[] = [];
  const enqueueInputs: Array<{ name: string }> = [];
  const itemIdToRecordIdx = new Map<string, number>();

  for (const idx of input.recordIndices) {
    const r = records[idx] as Record<string, unknown>;
    if (!r) continue;
    if ("employee" in r) {
      const e = r.employee as Record<string, unknown>;
      e.employeeId = "";
    } else {
      r.employeeId = "";
    }
    r.matchState = "lookup-pending";
    r.matchSource = null;
    r.matchConfidence = null;
    r.verification = null;
    r.forceResearch = true;
    const itemId = `ocr-force-${input.runId}-r${idx}`;
    itemIds.push(itemId);
    itemIdToRecordIdx.set(itemId, idx);
    const name = spec.carryForwardKey(r);
    enqueueInputs.push({ name });
  }

  emitTrackerRow(
    {
      workflow: WORKFLOW,
      timestamp: new Date().toISOString(),
      id: input.sessionId,
      runId: input.runId,
      status: "running",
      step: "person-lookup",
      data: { records: JSON.stringify(records), archetype: "preview" },
    },
    trackerDir,
  );

  type EidLookupChildInput = { name: string };
  interface FanOutGroup { itemId: string; input: EidLookupChildInput; aliasItemIds: string[] }
  const groupsByInputKey = new Map<string, FanOutGroup>();
  enqueueInputs.forEach((inp, arrayPos) => {
    const itemId = itemIds[arrayPos] ?? "";
    const key = JSON.stringify(inp);
    const existing = groupsByInputKey.get(key);
    if (existing) existing.aliasItemIds.push(itemId);
    else groupsByInputKey.set(key, { itemId, input: inp, aliasItemIds: [itemId] });
  });
  const groups = [...groupsByInputKey.values()];
  const aliasItemIdsByDispatchedItemId = new Map(groups.map((g) => [g.itemId, g.aliasItemIds]));

  const { personLookupWorkflow } = await loadPersonLookup();
  const { byItemId, missingItemIds } = await fanOutAndWatch<EidLookupChildInput>({
    sessionId: input.sessionId,
    runId: input.runId,
    parentRunId: input.runId,
    trackerDir,
    date,
    child: personLookupWorkflow as never,
    children: groups.map((g) => ({ input: g.input, itemId: g.itemId })),
    timeoutMs: 30 * 60_000,
    ...(opts._enqueueOverride
      ? { dispatch: async (children) => opts._enqueueOverride!(children.map((c) => c.itemId), children.map((c) => c.input)) }
      : {}),
    ...(opts._watchChildRunsOverride ? { watch: opts._watchChildRunsOverride } : {}),
  });

  for (const [dispatchedItemId, outcome] of byItemId) {
    const aliasItemIds = aliasItemIdsByDispatchedItemId.get(dispatchedItemId);
    if (!aliasItemIds) {
      throw new Error(
        `force-research: person-lookup outcome for unexpected itemId "${dispatchedItemId}" — ` +
          `not one of the ${groups.length} dispatched fan-out children`,
      );
    }
    for (const aliasItemId of aliasItemIds) {
      const idx = itemIdToRecordIdx.get(aliasItemId);
      if (idx === undefined) continue;
      patchOcrRecordFromEidLookupOutcome(records, idx, outcome, "name");
    }
  }

  for (const dispatchedItemId of missingItemIds) {
    const aliasItemIds = aliasItemIdsByDispatchedItemId.get(dispatchedItemId) ?? [dispatchedItemId];
    for (const aliasItemId of aliasItemIds) {
      const idx = itemIdToRecordIdx.get(aliasItemId);
      if (idx === undefined) continue;
      patchOcrRecordUnresolved(
        records,
        idx,
        "eid-lookup timed out without a result",
      );
    }
  }

  const parentRunId = (latest.data?.parentRunId) ?? latest.parentRunId;
  const parentSubject =
    readQueueTitle(latest.data) ??
    (latest.data?.parentSubject);
  const snapshotArgs = {
    base: { ...(latest.data ?? {}) },
    sessionId: input.sessionId,
    runId: input.runId,
    records,
    step: "awaiting-approval",
    parent: {
      ...(parentRunId ? { parentRunId } : {}),
      ...(parentSubject ? { parentSubject } : {}),
    },
    trackerDir,
  } as const;
  emitOcrReviewSnapshot({ ...snapshotArgs, status: "running" });
  emitOcrReviewSnapshot({ ...snapshotArgs, status: "done" });
}

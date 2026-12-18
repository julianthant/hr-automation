import { loadPersonLookup, loadI9Lookup } from "../../catalog.js";
import { randomUUID } from "node:crypto";
import { dateLocal } from "@hr-automation/tracker/jsonl";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { type ChildOutcome, type WatchChildRunsOpts } from "@hr-automation/runtime/watch-child-runs";
import { fanOutAndWatch } from "@hr-automation/services/ocr/fan-out";
import { emitOcrReviewSnapshot } from "@hr-automation/services/ocr/review-snapshot";
import {
  patchOcrRecordFromEidLookupOutcome,
  patchOcrRecordUnresolved,
} from "@hr-automation/services/ocr/eid-lookup-results";
import {
  applyI9ToVerifyRecord,
  applyPersonLookupToVerifyRecord,
  buildVerifyChecks,
  type VerifyPreviewRecord,
} from "../../forms/verify.js";
import { parsePersonOrgNameInput } from "@hr-automation/systems/ucpath/person-org-summary";
import { readQueueTitle } from "@hr-automation/domain/queue-title";
import { tracePrefix } from "@hr-automation/domain/queue-trace-id";
import { log } from "@hr-automation/tracker/log";
const WORKFLOW = "ocr";

export type VerifyRelookupKind = "person" | "i9";

export interface VerifyRelookupInput {
  sessionId: string;
  runId: string;
  recordIndex: number;
  lookup: VerifyRelookupKind;
}

export interface VerifyRelookupOpts {
  trackerDir?: string;
  _watchChildRunsOverride?: (opts: WatchChildRunsOpts) => Promise<ChildOutcome[]>;
  _enqueueOverride?: (itemId: string, input: unknown) => Promise<void>;
}

function nonEmpty(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length === 0 ? null : t;
}

export async function runVerifyRelookup(
  input: VerifyRelookupInput,
  trackerDirOrOpts?: string | VerifyRelookupOpts,
): Promise<void> {
  const opts: VerifyRelookupOpts =
    typeof trackerDirOrOpts === "string"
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
  if (formType !== "verify") {
    throw new Error(`verify-relookup only applies to verify rows (got formType "${String(formType)}")`);
  }

  const records = JSON.parse(
    (latest.data?.records as unknown as string) ?? "[]",
  ) as VerifyPreviewRecord[];
  const recs = records as unknown[];
  const idx = input.recordIndex;
  const rec = records[idx];
  if (!rec) throw new Error(`No record at index ${idx}`);

  const name = nonEmpty(rec.name) ?? nonEmpty(rec.printedName);
  if (!name) throw new Error("Record has no name to look up");

  const frozenTraceId = nonEmpty(latest.data?.__traceId);
  const rootTracePrefix = frozenTraceId ? tracePrefix(frozenTraceId) : undefined;
  const parentSubject =
    readQueueTitle(latest.data) ??
    (latest.data?.parentSubject);

  const nonce = randomUUID().slice(0, 8);
  const itemId = `ocr-verify-relook-${input.lookup}-${input.runId}-r${idx}-${nonce}`;

  emitRelookupRow(input, latest, records, trackerDir, "running");

  if (input.lookup === "person") {
    await runPersonRelookup({
      input,
      idx,
      name,
      itemId,
      parentSubject,
      rootTracePrefix,
      trackerDir,
      date,
      records,
      recs,
      opts,
    });
  } else {
    if (rec.formKind !== "oath") {
      throw new Error(`i9 relookup only applies to oath records (got "${String(rec.formKind)}")`);
    }
    await runI9Relookup({
      input,
      idx,
      name,
      itemId,
      parentSubject,
      rootTracePrefix,
      trackerDir,
      date,
      records,
      opts,
    });
  }

  records[idx].checks = buildVerifyChecks(records[idx]);

  emitRelookupRow(input, latest, records, trackerDir, "running", "person-lookup");
  emitRelookupRow(input, latest, records, trackerDir, "done", "person-lookup");
}

async function runPersonRelookup(ctx: {
  input: VerifyRelookupInput;
  idx: number;
  name: string;
  itemId: string;
  parentSubject?: string;
  rootTracePrefix?: string;
  trackerDir?: string;
  date: string;
  records: VerifyPreviewRecord[];
  recs: unknown[];
  opts: VerifyRelookupOpts;
}): Promise<void> {
  const { input, idx, name, itemId, parentSubject, rootTracePrefix, trackerDir, date, records, recs, opts } = ctx;
  type PersonLookupChildInput = {
    name: string;
    includeCrmDates: true;
    keepNonHdh: true;
    taskGroupId: string;
    parentSubject?: string;
  };
  const childInput: PersonLookupChildInput = {
    name,
    includeCrmDates: true,
    keepNonHdh: true,
    taskGroupId: input.sessionId,
    ...(parentSubject ? { parentSubject } : {}),
  };

  const { personLookupWorkflow } = await loadPersonLookup();
  const { byItemId } = await fanOutAndWatch<PersonLookupChildInput>({
    sessionId: input.sessionId,
    runId: input.runId,
    parentRunId: input.runId,
    trackerDir,
    date,
    child: personLookupWorkflow as never,
    children: [{ input: childInput, itemId }],
    timeoutMs: 30 * 60_000,
    ...(rootTracePrefix ? { rootTracePrefix } : {}),
    ...(opts._enqueueOverride
      ? { dispatch: async () => opts._enqueueOverride!(itemId, childInput) }
      : {}),
    ...(opts._watchChildRunsOverride ? { watch: opts._watchChildRunsOverride } : {}),
  });

  const outcome = byItemId.get(itemId);
  if (outcome) {
    patchOcrRecordFromEidLookupOutcome(recs, idx, outcome, "name");
    applyPersonLookupToVerifyRecord(records[idx], outcome.data);
  } else {
    patchOcrRecordUnresolved(recs, idx, "person-lookup timed out without a result");
  }
}

async function runI9Relookup(ctx: {
  input: VerifyRelookupInput;
  idx: number;
  name: string;
  itemId: string;
  parentSubject?: string;
  rootTracePrefix?: string;
  trackerDir?: string;
  date: string;
  records: VerifyPreviewRecord[];
  opts: VerifyRelookupOpts;
}): Promise<void> {
  const { input, idx, name, itemId, parentSubject, rootTracePrefix, trackerDir, date, records, opts } = ctx;
  let parsed: { lastName: string; first: string };
  try {
    parsed = parsePersonOrgNameInput(name);
  } catch (err) {
    throw new Error(`Cannot parse name "${name}" for I-9 lookup`, { cause: err });
  }
  if (!parsed.lastName || !parsed.first) {
    throw new Error(`Name "${name}" is missing a first or last name for I-9 lookup`);
  }

  type I9ChildInput = { lastName: string; firstName: string; parentSubject?: string };
  const childInput: I9ChildInput = {
    lastName: parsed.lastName,
    firstName: parsed.first,
    ...(parentSubject ? { parentSubject } : {}),
  };

  const { i9LookupWorkflow } = await loadI9Lookup();
  const { byItemId } = await fanOutAndWatch<I9ChildInput>({
    sessionId: input.sessionId,
    runId: input.runId,
    parentRunId: input.runId,
    trackerDir,
    date,
    child: i9LookupWorkflow as never,
    watchWorkflow: "i9-lookup",
    children: [{ input: childInput, itemId }],
    timeoutMs: 30 * 60_000,
    ...(rootTracePrefix ? { rootTracePrefix } : {}),
    ...(opts._enqueueOverride
      ? { dispatch: async () => opts._enqueueOverride!(itemId, childInput) }
      : {}),
    ...(opts._watchChildRunsOverride ? { watch: opts._watchChildRunsOverride } : {}),
  });

  const outcome = byItemId.get(itemId);
  if (outcome) {
    applyI9ToVerifyRecord(records[idx], outcome.data);
  } else {
    log.warn(`[verify/relookup] i9 lookup for record ${idx} timed out without a result`);
  }
}

function emitRelookupRow(
  input: VerifyRelookupInput,
  latest: { data?: Record<string, unknown>; parentRunId?: string },
  records: VerifyPreviewRecord[],
  trackerDir: string | undefined,
  status: "running" | "done",
  step: "verify-relookup" | "person-lookup" = "verify-relookup",
): void {
  const parentRunId =
    (latest.data?.parentRunId as string | undefined) ?? latest.parentRunId;
  const parentSubject =
    readQueueTitle(latest.data) ??
    (latest.data?.parentSubject as string | undefined);
  emitOcrReviewSnapshot({
    base: { ...(latest.data ?? {}) },
    sessionId: input.sessionId,
    runId: input.runId,
    records,
    status,
    step,
    parent: {
      ...(parentRunId ? { parentRunId } : {}),
      ...(parentSubject ? { parentSubject } : {}),
    },
    trackerDir,
  });
}

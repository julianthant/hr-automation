import { randomUUID, type UUID } from "node:crypto";
import { z } from "zod/v4";
import { appendLogEntry, emitTrackerRow } from "@hr-automation/tracker/jsonl";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { tracePrefix } from "@hr-automation/domain/queue-trace-id";
import { runOptionsToDaemonFlags, type RunOptions } from "@hr-automation/contracts/run-options";
import type { DaemonFlags } from "@hr-automation/contracts/daemon";
import { getTimekeeperName } from "@hr-automation/services/config";
import { displayPersonName } from "@hr-automation/domain/identity/person-name";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import {
  I9PreviewRecordSchema,
  buildI9DisplayName,
  buildI9PersonMatchInput,
  normalizeI9Dob,
  type I9PreviewRecord,
  isI9Section1,
  i9SheetName,
} from "@hr-automation/workflows/forms/i9";
import type { I9CheckMemberInput } from "@hr-automation/workflows/i9-check/schema";
import { buildFanOutItemIdResolver } from "./approve.js";
import {
  composeFanOutMemberTraceId,
  withMemberShapeRuntimeOption,
  withRootTracePrefixRuntimeOption,
} from "./fan-out-runtime-options.js";

const I9RecordsSchema = z.array(I9PreviewRecordSchema);

export interface I9CheckMemberLog {
  level: "step" | "success" | "warn" | "error";
  message: string;
}

export interface I9CheckDisplayFailure {
  index: number;
  name: string;
  error: string;
  logs: I9CheckMemberLog[];
}

export interface I9CheckMemberTaskPlan {
  input: I9CheckMemberInput;
  itemId: string;
  seedData: Record<string, string>;
  logs: I9CheckMemberLog[];
}

export interface I9CheckMemberPlan {
  tasks: I9CheckMemberTaskPlan[];
  displayFailures: I9CheckDisplayFailure[];
}

function nonEmpty(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length === 0 ? null : t;
}

function buildProvenanceLogs(
  rec: I9PreviewRecord,
  name: string,
  searchCriteria?: { ssn: boolean; dob: string | null },
): I9CheckMemberLog[] {
  const logs: I9CheckMemberLog[] = [];
  logs.push({
    level: "step",
    message: rec.orphanSection2
      ? `Employer Section 2 sheet read from page ${rec.sourcePage} — name "${name}" (its Section 1 page is missing from the packet)`
      : `I-9 Section 1 read from page ${rec.sourcePage} — name "${name}"`
        + (rec.extractedBy ? ` (extracted by ${rec.extractedBy})` : ""),
  });

  if (rec.corroboration === "confirmed") {
    logs.push({
      level: "step",
      message: "Cross-checked against the employer's Section 2 sheet — the two readings agree.",
    });
  } else if (rec.corroboration === "disputed") {
    logs.push({
      level: "warn",
      message:
        `DISPUTED by the employer's Section 2 sheet on: ${rec.disputedFields.join(", ")}. `
        + `The disputed field(s) will NOT be used to search UCPath.`,
    });
  } else if (isI9Section1(rec)) {
    logs.push({
      level: "step",
      message: "No Section 2 sheet found for this person — the read could not be cross-checked.",
    });
  }
  if (rec.illegible.length > 0) {
    logs.push({
      level: "warn",
      message:
        `Not legible on the scan, so left EMPTY rather than guessed: ${rec.illegible.join(", ")}. `
        + `A guessed digit would have searched UCPath for the wrong person.`,
    });
  }

  if (searchCriteria) {
    logs.push({
      level: "step",
      message:
        `UCPath search criteria: name "${name}", `
        + `DOB ${searchCriteria.dob ?? "(not used)"}, `
        + `SSN ${searchCriteria.ssn ? "supplied" : "(not used)"} `
        + `— a wrong digit in ANY of these returns "no results", which reads the same as a real absence. `
        + `The search runs as this row's i9-check task.`,
    });
  }
  for (const note of rec.notes) logs.push({ level: "step", message: `OCR note: ${note}` });
  for (const warning of rec.warnings) logs.push({ level: "warn", message: `OCR warning: ${warning}` });
  if (rec.originallyMissing.length > 0) {
    logs.push({
      level: "warn",
      message: `Section 1 fields genuinely blank on the paper: ${rec.originallyMissing.join(", ")}`,
    });
  }
  return logs;
}

function rosterSeed(rec: I9PreviewRecord): I9CheckMemberInput["roster"] {
  const seed: NonNullable<I9CheckMemberInput["roster"]> = {
    ...(rec.ppsEid ? { ppsEid: rec.ppsEid } : {}),
    ...(rec.ppsEidPadded ? { ppsEidPadded: rec.ppsEidPadded } : {}),
    ...(rec.rosterEmplId ? { emplId: rec.rosterEmplId } : {}),
    ...(rec.i9SeparationDate ? { separationDate: rec.i9SeparationDate } : {}),
  };
  return Object.keys(seed).length > 0 ? seed : undefined;
}

export function buildI9CheckMemberPlan(
  records: I9PreviewRecord[],
  ctx: { sessionId: string; ocrRunId: string },
): I9CheckMemberPlan {
  const tasks: I9CheckMemberTaskPlan[] = [];
  const displayFailures: I9CheckDisplayFailure[] = [];

  for (let index = 0; index < records.length; index++) {
    const rec = records[index];
    const itemId = `i9-check-${ctx.sessionId}-r${index}`;

    if (rec.orphanSection2) {
      const rawSheetName = i9SheetName(rec) || nonEmpty(rec.section2Name);
      const name = rawSheetName ? displayPersonName(rawSheetName) : null;
      if (!name) {
        const failure: I9CheckDisplayFailure = {
          index,
          name: `Page ${rec.sourcePage} — Section 2, unreadable name`,
          error:
            `A Section 2 sheet on page ${rec.sourcePage} has no Section 1 page in the packet AND its `
            + `name line could not be read — this person cannot be checked. Verify the scan.`,
          logs: [],
        };
        failure.logs = buildProvenanceLogs(rec, failure.name);
        displayFailures.push(failure);
        continue;
      }
      const hire = nonEmpty(rec.hireDate) ?? nonEmpty(rec.section2HireDate);
      tasks.push({
        itemId,
        input: {
          mode: "i9-check",
          person: {
            name,
            ...(hire ? { hireDate: normalizeI9Dob(hire) ?? hire } : {}),
            section2Page: rec.sourcePage,
            orphanSection2: true,
          },
          ...(rosterSeed(rec) ? { roster: rosterSeed(rec) } : {}),
          ocrSessionId: ctx.sessionId,
          ocrRunId: ctx.ocrRunId,
          recordIndex: index,
        },
        seedData: buildSeedData(rec, name, ctx, { orphan: true }),
        logs: [
          ...buildProvenanceLogs(rec, name, { ssn: false, dob: null }),
          {
            level: "warn",
            message:
              `The Section 1 page for this person is MISSING from the packet (Section 2 is on page `
              + `${rec.sourcePage}) — the UCPath check runs on the employer's name line alone. `
              + `Locate the missing Section 1 page.`,
          },
        ],
      });
      continue;
    }

    if (!isI9Section1(rec)) {
      continue;
    }

    const name = nonEmpty(rec.name) ?? (buildI9DisplayName(rec) || null);
    const pmInput = buildI9PersonMatchInput(rec, {});
    if (!name && !pmInput) {
      const failure: I9CheckDisplayFailure = {
        index,
        name: `Page ${rec.sourcePage} — unreadable Section 1`,
        error:
          `Section 1 on page ${rec.sourcePage} could not be read (no legible name) — this person `
          + `cannot be checked against UCPath. Verify the scan and re-upload.`,
        logs: [],
      };
      failure.logs = buildProvenanceLogs(rec, failure.name);
      displayFailures.push(failure);
      continue;
    }

    const displayName = name ?? displayPersonName(`${pmInput!.lastName}, ${pmInput!.firstName}`);
    tasks.push({
      itemId,
      input: {
        mode: "i9-check",
        person: {
          name: displayName,
          ...(nonEmpty(rec.lastName) ? { lastName: nonEmpty(rec.lastName)! } : {}),
          ...(nonEmpty(rec.firstName) ? { firstName: nonEmpty(rec.firstName)! } : {}),
          ...(nonEmpty(rec.middleInitial) ? { middleInitial: nonEmpty(rec.middleInitial)! } : {}),
          ...(pmInput?.ssn ? { ssn: pmInput.ssn } : {}),
          ...(pmInput?.dob ? { dob: pmInput.dob } : {}),
          ...(nonEmpty(rec.hireDate) ? { hireDate: nonEmpty(rec.hireDate)! } : {}),
          sourcePage: rec.sourcePage,
          ...(rec.section2Page !== undefined ? { section2Page: rec.section2Page } : {}),
        },
        ...(rosterSeed(rec) ? { roster: rosterSeed(rec) } : {}),
        ocrSessionId: ctx.sessionId,
        ocrRunId: ctx.ocrRunId,
        recordIndex: index,
      },
      seedData: buildSeedData(rec, displayName, ctx, { orphan: false }),
      logs: buildProvenanceLogs(rec, displayName, {
        ssn: Boolean(pmInput?.ssn),
        dob: pmInput?.dob ?? null,
      }),
    });
  }
  return { tasks, displayFailures };
}

function buildSeedData(
  rec: I9PreviewRecord,
  name: string,
  ctx: { sessionId: string; ocrRunId: string },
  opts: { orphan: boolean },
): Record<string, string> {
  return {
    i9Check: "true",
    name,
    ...(rec.ppsEid ? { ppsEid: rec.ppsEid } : {}),
    ...(rec.i9SeparationDate ? { separationDate: rec.i9SeparationDate } : {}),
    ...(nonEmpty(rec.hireDate) || opts.orphan
      ? { i9HireDate: nonEmpty(rec.hireDate) ?? nonEmpty(rec.section2HireDate) ?? "" }
      : {}),
    section1Present: opts.orphan ? "Missing" : `Yes — page ${rec.sourcePage}`,
    section2Present: opts.orphan
      ? `Yes — page ${rec.sourcePage}`
      : rec.section2Page !== undefined
        ? `Yes — page ${rec.section2Page}`
        : "Missing",
    ocrSessionId: ctx.sessionId,
    ocrRunId: ctx.ocrRunId,
    __subject: name,
    __subjectKind: "person",
  };
}

export interface EnqueueI9CheckMemberTasksArgs {
  sessionId: string;
  ocrRunId: string;
  operation: {
    workflow: string;
    runId: string;
    traceId: string;
  };
  runOptions?: RunOptions | undefined;
  trackerDir?: string | undefined;
  ensureDaemonsAndEnqueueOverride?: (
    wf: unknown,
    inputs: unknown[],
    flags: DaemonFlags,
    opts: Record<string, unknown>,
  ) => Promise<unknown>;
}

export interface I9CheckFanOutSummary {
  enqueued: number;
  displayFailed: number;
}

export async function enqueueI9CheckMemberTasks(
  args: EnqueueI9CheckMemberTasksArgs,
): Promise<I9CheckFanOutSummary> {
  const { sessionId, ocrRunId, operation, trackerDir } = args;
  const row = findLatestEntryForPredicate({
    workflow: "ocr",
    ...(trackerDir !== undefined ? { trackerDir } : {}),
    lookbackDays: 2,
    predicate: (e) =>
      e.id === sessionId && e.runId === ocrRunId && typeof e.data?.records === "string",
  });
  if (!row) {
    throw new Error(
      `I-9 check fan-out: no records row found for completed OCR run ${ocrRunId} (session ${sessionId}) — cannot enqueue i9-check member tasks`,
    );
  }
  const parsed = I9RecordsSchema.safeParse(JSON.parse(row.data!.records));
  if (!parsed.success) {
    throw new Error(
      `I-9 check fan-out: records on OCR run ${ocrRunId} (session ${sessionId}) failed to parse: ${parsed.error.message}`,
    );
  }

  try {
    getTimekeeperName();
  } catch (err) {
    throw new Error(
      `I-9 check fan-out: operator identity is not set — set TIMEKEEPER_NAME (Settings → General); ` +
        `it becomes the retention tracker's Reviewer Name. (${errorMessage(err)})`,
      { cause: err },
    );
  }

  const plan = buildI9CheckMemberPlan(parsed.data, { sessionId, ocrRunId });
  const rootPrefix = tracePrefix(operation.traceId);

  for (const failure of plan.displayFailures) {
    emitDisplayFailureRow(failure, { sessionId, ocrRunId, operation, trackerDir, rootPrefix });
  }

  if (plan.tasks.length > 0) {
    const runIds: UUID[] = plan.tasks.map(() => randomUUID());
    const logicalInputs = plan.tasks.map((t) => t.input);
    const wrappedInputs = logicalInputs.map((input) =>
      withMemberShapeRuntimeOption(
        withRootTracePrefixRuntimeOption(input, rootPrefix),
        "operation-member",
      ),
    );
    const deriveItemId = buildFanOutItemIdResolver(
      logicalInputs,
      plan.tasks.map((t) => t.itemId),
      "i9-check",
    );
    const planByItemId = new Map(plan.tasks.map((t) => [t.itemId, t]));
    const daemonFlags = runOptionsToDaemonFlags(args.runOptions);

    const onPreEmitPending = (
      _item: unknown,
      childRunId: string,
      passedParentRunId: string | undefined,
      itemId: string,
    ): void => {
      const task = planByItemId.get(itemId);
      const memberTraceId = composeFanOutMemberTraceId(rootPrefix, childRunId);
      emitTrackerRow(
        {
          workflow: operation.workflow,
          timestamp: new Date().toISOString(),
          id: itemId,
          runId: childRunId,
          status: "pending",
          data: {
            archetype: "operation-member",
            queueRowKind: "person",
            __id: itemId,
            ...(task ? task.seedData : {}),
            ...(memberTraceId ? { __traceId: memberTraceId } : {}),
          },
          ...(passedParentRunId ?? operation.runId
            ? { parentRunId: passedParentRunId ?? operation.runId }
            : {}),
        },
        trackerDir,
      );
      for (const line of task?.logs ?? []) {
        appendLogEntry(
          {
            workflow: operation.workflow,
            itemId,
            runId: childRunId,
            level: line.level,
            message: line.message,
            ts: new Date().toISOString(),
          },
          trackerDir,
        );
      }
    };

    const enqueueOpts = {
      trackerDir,
      deriveItemId,
      runIds,
      existingTaskPolicy: "idempotent",
      parentRunId: operation.runId,
      onPreEmitPending,
    };
    if (args.ensureDaemonsAndEnqueueOverride) {
      await args.ensureDaemonsAndEnqueueOverride(
        { name: "i9-check" },
        wrappedInputs,
        daemonFlags,
        enqueueOpts,
      );
    } else {
      const { loadWorkflow } = await import("@hr-automation/workflows/catalog");
      const i9Wf = await loadWorkflow("i9-check");
      if (!i9Wf) {
        throw new Error("I-9 check fan-out: i9-check workflow could not be loaded");
      }
      const { ensureDaemonsAndEnqueue } = await import("@hr-automation/runtime/daemon/client");
      await ensureDaemonsAndEnqueue(i9Wf, wrappedInputs as never, daemonFlags, enqueueOpts as never);
    }
  }

  log.success(
    `[i9-check] fan-out complete — ${plan.tasks.length} member task(s) enqueued to i9-check, `
      + `${plan.displayFailures.length} unsearchable page(s) surfaced as failed rows (session ${sessionId}). `
      + `Each member appends one row to the master I-9 retention tracker; a re-run appends again.`,
  );
  return { enqueued: plan.tasks.length, displayFailed: plan.displayFailures.length };
}

function emitDisplayFailureRow(
  failure: I9CheckDisplayFailure,
  ctx: {
    sessionId: string;
    ocrRunId: string;
    operation: { workflow: string; runId: string; traceId: string };
    trackerDir?: string | undefined;
    rootPrefix: string | undefined;
  },
): void {
  const memberRunId = randomUUID();
  const memberItemId = `i9-check-${ctx.sessionId}-r${failure.index}`;
  emitTrackerRow(
    {
      workflow: ctx.operation.workflow,
      timestamp: new Date().toISOString(),
      id: memberItemId,
      runId: memberRunId,
      parentRunId: ctx.operation.runId,
      status: "failed",
      step: "i9-check",
      data: {
        archetype: "operation-member",
        queueRowKind: "person",
        i9Check: "true",
        displayOnly: "true",
        name: failure.name,
        ocrSessionId: ctx.sessionId,
        ocrRunId: ctx.ocrRunId,
        __id: memberItemId,
        __subject: failure.name,
        __subjectKind: "person",
        ...(composeFanOutMemberTraceId(ctx.rootPrefix, memberRunId)
          ? { __traceId: composeFanOutMemberTraceId(ctx.rootPrefix, memberRunId)! }
          : {}),
      },
      error: failure.error,
    },
    ctx.trackerDir,
  );
  for (const line of failure.logs) {
    appendLogEntry(
      {
        workflow: ctx.operation.workflow,
        itemId: memberItemId,
        runId: memberRunId,
        level: line.level,
        message: line.message,
        ts: new Date().toISOString(),
      },
      ctx.trackerDir,
    );
  }
  appendLogEntry(
    {
      workflow: ctx.operation.workflow,
      itemId: memberItemId,
      runId: memberRunId,
      level: "error",
      message: failure.error,
      ts: new Date().toISOString(),
    },
    ctx.trackerDir,
  );
}

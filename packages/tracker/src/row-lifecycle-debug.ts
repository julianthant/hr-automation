import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resolveRowArchetype, type RowArchetype } from "@hr-automation/domain/row-archetype";
import { log } from "./log.js";
import { buildTrackerQueueSurfaces } from "@hr-automation/domain/queue-surfaces";
import { DEFAULT_DIR, dateLocal, listWorkflows, readEntries } from "./jsonl-io.js";
import type { TrackerEntry } from "./jsonl.js";

const TERMINAL_STATUSES = new Set<TrackerEntry["status"]>(["done", "failed", "skipped"]);

export type RowCause = "create" | "retry" | "reassign" | "cancel" | "discard" | "ocr-approval";

export type RowEventType = RowCause | "reach-terminal" | "post-terminal-surface-change";

export interface RowSnapshot {
  ts: string;
  runId?: string;
  status: TrackerEntry["status"];
  step?: string;

  surface: string;
  archetype: RowArchetype;

  trigger: "self" | "sibling";
  cause?: RowCause;
  memberCount: number;

  data: Record<string, string>;

  dataChanged: string[];
}

export interface RowLifecycleEvent {
  ts: string;
  type: RowEventType;
  runId?: string;
  fromRunId?: string;
  toRunId?: string;
  fromSurface?: string;
  toSurface?: string;
}

export interface RowLifecycle {
  workflow: string;
  id: string;
  subject?: string;
  subjectKind?: string;
  archetype: RowArchetype;
  firstSeen: string;
  lastSeen: string;

  runIds: string[];
  attemptCount: number;
  parentRunId?: string;
  isAnchor: boolean;
  memberIds: string[];
  input?: Record<string, unknown>;
  currentStatus: TrackerEntry["status"];
  currentStep?: string;
  currentSurface: string;
  terminal: boolean;

  terminalAt?: string;

  reopenedAfterTerminal: boolean;

  postTerminalSurfaceChanges: number;
  endState: { status: TrackerEntry["status"]; step?: string; surface: string };
  history: RowSnapshot[];
  events: RowLifecycleEvent[];
}

export interface TransitionTrailLine {
  ts: string;
  workflow: string;
  id: string;
  runId?: string;

  seq: number;
  trigger: "self" | "sibling";
  cause: RowCause | null;
  from: { status: string; step: string | null; surface: string } | null;
  to: { status: string; step: string | null; surface: string };
  archetype: RowArchetype;
  memberCount: number;
  dataChanged: string[];
}

export interface RowSurfaceClassification {
  surface: string;
  memberIds: string[];
}

function runIdFor(entry: Pick<TrackerEntry, "id" | "runId">): string {
  return entry.runId ?? entry.id;
}

function sortedDataJson(data: Record<string, string>): string {
  return JSON.stringify(data, Object.keys(data).sort());
}

function diffDataKeys(
  prev: Record<string, string>,
  cur: Record<string, string>,
): string[] {
  const keys = new Set([...Object.keys(prev), ...Object.keys(cur)]);
  return [...keys].filter((k) => prev[k] !== cur[k]).sort();
}

function stateSignature(parts: {
  status: string;
  step?: string;
  surface: string;
  archetype: string;
  memberCount: number;
  data: Record<string, string>;
}): string {
  return [
    parts.status,
    parts.step ?? "",
    parts.surface,
    parts.archetype,
    parts.memberCount,
    sortedDataJson(parts.data),
  ].join("|");
}

export function resolveRowSurfaces(
  liveEntries: TrackerEntry[],
): Map<string, RowSurfaceClassification> {
  const out = new Map<string, RowSurfaceClassification>();

  for (const entry of liveEntries) {
    if (
      entry.status === "failed" &&
      entry.step === "discarded" &&
      resolveRowArchetype(entry) === "preview"
    ) {
      out.set(entry.id, { surface: "discarded", memberIds: [] });
    }
  }

  const built = buildTrackerQueueSurfaces({
    entries: liveEntries,
    delegationSourceEntries: liveEntries,
  });

  const byRunId = new Map<string, TrackerEntry>();
  for (const entry of liveEntries) byRunId.set(runIdFor(entry), entry);

  for (const group of built.groupRows) {
    const memberIds = group.members.map((m) => m.id);
    if (group.kind === "preview") {
      out.set(group.parent.id, {
        surface: `card:preview:${group.approvalState}`,
        memberIds,
      });
    } else {
      const anchor = byRunId.get(group.parentRunId);
      if (anchor && !out.has(anchor.id)) {
        out.set(anchor.id, { surface: `card:${group.kind}`, memberIds });
      }
    }
  }
  for (const group of built.groupRows) {
    for (const member of group.members) {
      if (!out.has(member.id)) {
        out.set(member.id, { surface: `member:${group.kind}`, memberIds: [] });
      }
    }
  }
  for (const entry of built.flatEntries) {
    if (!out.has(entry.id)) out.set(entry.id, { surface: "flat", memberIds: [] });
  }
  for (const entry of liveEntries) {
    if (!out.has(entry.id)) out.set(entry.id, { surface: "hidden", memberIds: [] });
  }
  return out;
}

export function buildRowLifecycles(
  workflow: string,
  rawEntries: TrackerEntry[],
): RowLifecycle[] {
  const entries = rawEntries
    .filter((e) => e.workflow === workflow)
    .slice()
    .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));

  const liveById = new Map<string, TrackerEntry>();
  const cycles = new Map<string, RowLifecycle>();
  const lastSnap = new Map<string, RowSnapshot>();
  const accumByRow = new Map<string, Record<string, string>>();

  for (const entry of entries) {
    liveById.set(entry.id, entry);
    const surfaces = resolveRowSurfaces([...liveById.values()]);

    for (const [id, live] of liveById) {
      const classification = surfaces.get(id) ?? { surface: "hidden", memberIds: [] };
      observeRow({
        workflow,
        id,
        live,
        classification,
        isSelf: id === entry.id,
        ts: entry.timestamp,
        cycles,
        lastSnap,
        accumByRow,
      });
    }
  }

  return [...cycles.values()];
}

interface ObserveArgs {
  workflow: string;
  id: string;
  live: TrackerEntry;
  classification: RowSurfaceClassification;
  isSelf: boolean;
  ts: string;
  cycles: Map<string, RowLifecycle>;
  lastSnap: Map<string, RowSnapshot>;
  accumByRow: Map<string, Record<string, string>>;
}

function rowCycle({ workflow, id, live, classification: { surface }, ts, cycles }: ObserveArgs,
  archetype: RowLifecycle["archetype"]) {
  let cycle = cycles.get(id);
  if (!cycle) {
    cycle = {
      workflow,
      id,
      archetype,
      firstSeen: ts,
      lastSeen: ts,
      runIds: [],
      attemptCount: 0,
      isAnchor: false,
      memberIds: [],
      currentStatus: live.status,
      currentSurface: surface,
      terminal: false,
      reopenedAfterTerminal: false,
      postTerminalSurfaceChanges: 0,
      endState: { status: live.status, surface },
      history: [],
      events: [],
    };
    cycles.set(id, cycle);
  }
  return cycle;
}

function rowCause({ isSelf, live }: ObserveArgs, prev: RowSnapshot | undefined, cycle: RowLifecycle,
  archetype: RowLifecycle["archetype"]) {
  const wasTerminal = cycle.terminal;
  const currentRunId = cycle.runIds[cycle.runIds.length - 1];

  let cause: RowCause | undefined;
  if (!prev) {
    cause = "create";
  } else if (isSelf) {
    if (live.status === "pending" && wasTerminal && live.runId && live.runId !== currentRunId) {
      cause = "retry";
    } else if (
      live.status === "pending" &&
      live.runId &&
      live.runId === currentRunId &&
      prev.status !== "pending"
    ) {

      cause = "reassign";
    } else if (live.status === "failed" && live.step === "cancelled") {
      cause = "cancel";
    } else if (live.status === "failed" && live.step === "discarded") {
      cause = "discard";
    } else if (
      live.status === "done" &&
      (live.data?.archetype === "batch" || archetype === "preview") &&
      live.workflow === "ocr" &&

      (live.step === "approved" || live.step === undefined)
    ) {
      cause = "ocr-approval";
    }
  }
  return cause;
}

function advanceCycle(args: ObserveArgs, cycle: RowLifecycle, snapshot: RowSnapshot, prev?: RowSnapshot) {
  const { ts, live, classification: { surface, memberIds } } = args;
  const { archetype, cause, data: accum } = snapshot;
  const wasTerminal = cycle.terminal;
  const isTerminal = TERMINAL_STATUSES.has(live.status);
  const currentRunId = cycle.runIds[cycle.runIds.length - 1];
  if (cause === "retry") {
    cycle.events.push({
      ts,
      type: "retry",
      ...(currentRunId ? { fromRunId: currentRunId } : {}),
      ...(live.runId ? { toRunId: live.runId } : {}),
    });
    cycle.reopenedAfterTerminal = true;
  } else if (cause) {
    cycle.events.push({ ts, type: cause, ...(live.runId ? { runId: live.runId } : {}) });
  }

  if (prev && prev.surface !== surface && wasTerminal && cause !== "retry" && cause !== "reassign") {
    cycle.postTerminalSurfaceChanges += 1;
    cycle.events.push({
      ts,
      type: "post-terminal-surface-change",
      fromSurface: prev.surface,
      toSurface: surface,
    });
  }

  if (isTerminal && !wasTerminal) {
    cycle.events.push({ ts, type: "reach-terminal", ...(live.runId ? { runId: live.runId } : {}) });
    if (!cycle.terminalAt) cycle.terminalAt = ts;
  }

  cycle.archetype = archetype;
  cycle.lastSeen = ts;
  cycle.terminal = isTerminal;
  cycle.currentStatus = live.status;
  if (live.step) cycle.currentStep = live.step;
  else delete cycle.currentStep;
  cycle.currentSurface = surface;
  cycle.memberIds = memberIds;
  cycle.isAnchor = archetype === "operation" || memberIds.length > 0;
  cycle.endState = { status: live.status, ...(live.step ? { step: live.step } : {}), surface };
  if (live.parentRunId) cycle.parentRunId = live.parentRunId;
  if (live.input) cycle.input = live.input;
  if (live.runId && currentRunId !== live.runId) cycle.runIds.push(live.runId);
  cycle.attemptCount = Math.max(cycle.runIds.length, 1);
  if (accum.__subject) cycle.subject = accum.__subject;
  if (accum.__subjectKind) cycle.subjectKind = accum.__subjectKind;
}

function observeRow(args: ObserveArgs): void {
  const { id, live, classification, isSelf, ts, lastSnap, accumByRow } = args;
  const { surface, memberIds } = classification;
  const archetype = resolveRowArchetype(live);

  let accum = accumByRow.get(id) ?? {};
  if (isSelf && live.data) {
    accum = { ...accum, ...live.data };
    accumByRow.set(id, accum);
  }

  const signature = stateSignature({
    status: live.status,
    ...(live.step ? { step: live.step } : {}),
    surface,
    archetype,
    memberCount: memberIds.length,
    data: accum,
  });
  const prev = lastSnap.get(id);
  if (prev && stateSignature(prev) === signature) return;
  const cycle = rowCycle(args, archetype);
  const cause = rowCause(args, prev, cycle, archetype);
  const snapshot: RowSnapshot = {
    ts,
    ...(live.runId ? { runId: live.runId } : {}),
    status: live.status,
    ...(live.step ? { step: live.step } : {}),
    surface,
    archetype,
    trigger: isSelf ? "self" : "sibling",
    ...(cause ? { cause } : {}),
    memberCount: memberIds.length,
    data: { ...accum },
    dataChanged: prev ? diffDataKeys(prev.data, accum) : Object.keys(accum).sort(),
  };
  cycle.history.push(snapshot);
  lastSnap.set(id, snapshot);
  advanceCycle(args, cycle, snapshot, prev);
}

export function buildTransitionTrail(
  lifecyclesByWorkflow: Record<string, RowLifecycle[]>,
): TransitionTrailLine[] {
  const lines: TransitionTrailLine[] = [];
  for (const [workflow, lifecycles] of Object.entries(lifecyclesByWorkflow)) {
    for (const cycle of lifecycles) {
      cycle.history.forEach((snap, seq) => {
        const prev = seq > 0 ? cycle.history[seq - 1] : undefined;
        lines.push({
          ts: snap.ts,
          workflow,
          id: cycle.id,
          ...(snap.runId ? { runId: snap.runId } : {}),
          seq,
          trigger: snap.trigger,
          cause: snap.cause ?? null,
          from: prev
            ? { status: prev.status, step: prev.step ?? null, surface: prev.surface }
            : null,
          to: { status: snap.status, step: snap.step ?? null, surface: snap.surface },
          archetype: snap.archetype,
          memberCount: snap.memberCount,
          dataChanged: snap.dataChanged,
        });
      });
    }
  }
  lines.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return lines;
}

function writeRowLifecycleDebug(
  lifecyclesByWorkflow: Record<string, RowLifecycle[]>,
  dir: string,
): void {
  const debugDir = join(dir, "debug");
  mkdirSync(debugDir, { recursive: true });
  const date = dateLocal();

  writeFileSync(
    join(debugDir, `row-lifecycle-${date}.json`),
    JSON.stringify(
      { generatedAt: new Date().toISOString(), date, workflows: lifecyclesByWorkflow },
      null,
      2,
    ),
  );

  const trail = buildTransitionTrail(lifecyclesByWorkflow);
  writeFileSync(
    join(debugDir, `row-lifecycle-${date}.jsonl`),
    trail.map((line) => JSON.stringify(line)).join("\n") + (trail.length ? "\n" : ""),
  );
}

export function runRowLifecycleDebugSweep(dir: string = DEFAULT_DIR): void {
  try {
    const byWorkflow: Record<string, RowLifecycle[]> = {};
    for (const workflow of listWorkflows(dir)) {
      const lifecycles = buildRowLifecycles(workflow, readEntries(workflow, dir));
      if (lifecycles.length > 0) byWorkflow[workflow] = lifecycles;
    }
    if (Object.keys(byWorkflow).length > 0) {
      writeRowLifecycleDebug(byWorkflow, dir);
    }
  } catch (err) {
    log.warn(
      `row-lifecycle debug sweep failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

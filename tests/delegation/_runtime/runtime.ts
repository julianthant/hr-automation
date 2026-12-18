import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, type UUID } from "node:crypto";

import { Session } from "@hr-automation/browser/session";
import { runWorkflowDaemon } from "@hr-automation/runtime/daemon/daemon";
import { clear } from "@hr-automation/runtime/kernel/registry";
import {
  enqueueItems,
  readQueueStateIncludingTerminals,
} from "@hr-automation/runtime/daemon/queue";
import { findAliveDaemons, invalidateAliveDaemonsCache } from "@hr-automation/runtime/daemon/registry";
import { _resetRunRegistryForTests } from "@hr-automation/runtime/run-registry";
import { closeStateDbForTests } from "@hr-automation/tracker/state/db";
import { buildCancelRunningHandler } from "@hr-automation/runtime/control/cancel";
import { logFilePath, rowFilePath, rowsDir, logsDir } from "@hr-automation/tracker/paths";
import { dateLocal, parseWorkflowDateFilename } from "@hr-automation/tracker/jsonl";
import { buildOcrApproveHandler } from "@hr-automation/operations/ocr/approve";
import { _resetApprovalSignalRegistryForTests } from "@hr-automation/services/ocr/approval-signal";
import type { RegisteredWorkflow } from "@hr-automation/runtime/kernel/types";
import type { OcrInput } from "@hr-automation/workflows/ocr/schema";

import {
  createGateCoordinator,
  makeGatedWorkflow,
  type GatedInput,
  type GatedWorkflowSpec,
} from "./scenario-handler.js";
import {
  makeStubOcrWorkflow,
  registerOcrPdf,
  deriveRosterFromRawRecords,
  type StubOcrConfig,
  type StubOcrState,
  type StubRosterRow,
} from "./ocr-stub.js";
import {
  snapshotRow,
  snapshotGroupAnchor,
  readRowTimeline,
  type RowSnapshot,
  type GroupAnchorSnapshot,
} from "./snapshot-row.js";

export type DelegationWorkflow = RegisteredWorkflow<GatedInput, readonly string[]>;

export interface WorkflowRegistration {
  workflow: DelegationWorkflow | GatedWorkflowSpec;
  instances?: number;
}

function stubLaunch(): typeof Session.launch {
  return (async () =>
    Session.forTesting({
      systems: [],
      browsers: new Map(),
      readyPromises: new Map(),
    })) as unknown as typeof Session.launch;
}

export interface EnqueueOpts {
  runId?: string;
  parentRunId?: string;
  itemId?: string;
  renderAs?: "operation";
}

export interface WaitForEventOpts {
  runId?: string;
  step?: string;
  occasion?: string;
  childWorkflow?: string;
  count?: number;
  timeoutMs?: number;
}

interface LogLine {
  workflow?: string;
  runId?: string;
  itemId?: string;
  event?: string;
  step?: string;
  occasion?: string;
  childWorkflow?: string;
  count?: number;
}

export interface DashboardView {
  row(workflow: string, runId: string): RowSnapshot;
  groupAnchor(workflow: string, parentRunId: string): GroupAnchorSnapshot;
  timeline(workflow: string, runId: string): ReturnType<typeof readRowTimeline>;
}

export interface CreateDelegationRuntimeOpts {
  workflows: ReadonlyArray<DelegationWorkflow | GatedWorkflowSpec | WorkflowRegistration>;
  pdf?: string;
  ocr?: StubOcrConfig;
  idleTimeoutMs?: number;
}

export interface ApprovedChild {
  workflow: string;
  itemId: string;
  runId: string;
}

export interface EnqueueOcrOpts {
  fixturePath: string;
  originalName?: string;
  runId?: string;
  sessionId?: string;
  parentRunId?: string;
}

export interface EnqueueOcrResult {
  sessionId: string;
  runId: string;
  usedFixture: boolean;
}

export interface ApproveOcrOpts {
  sessionId: string;
  runId: string;
  records: Array<Record<string, unknown>>;
  childWorkflows?: ReadonlyArray<string>;
  childWorkflow?: string;
}

export interface DelegationRuntime {
  trackerDir: string;
  workflows: Map<string, DelegationWorkflow>;

  enqueue(
    workflow: DelegationWorkflow | string,
    input?: Partial<GatedInput> & { id?: string },
    opts?: EnqueueOpts,
  ): Promise<{ runId: string; itemId: string }>;

  waitForEvent(event: string, opts?: WaitForEventOpts): Promise<void>;

  holdAll(workflow: DelegationWorkflow | string, stage: string): void;
  release(runId: string, stage: string): void;

  cancel(runId: string): Promise<void>;

  children(parentRunId: string): Promise<Array<{ workflow: string; runId: string; itemId: string }>>;

  dashboard(): DashboardView;

  cleanup(): Promise<void>;

  daemons(
    workflow: DelegationWorkflow | string,
  ): Promise<Array<{ port: number; instanceId: string }>>;

  wake(workflow: DelegationWorkflow | string): Promise<void>;

  stopAll(workflow: DelegationWorkflow | string, opts?: { force?: boolean }): Promise<void>;

  stopInstance(
    workflow: DelegationWorkflow | string,
    opts?: { reassign?: boolean; holdingRunId?: string },
  ): Promise<{ instanceId: string; port: number }>;

  stubOcr(
    rawRecords: ReadonlyArray<Record<string, unknown>>,
    roster?: ReadonlyArray<StubRosterRow>,
  ): void;

  enqueueOcr(opts: EnqueueOcrOpts): Promise<EnqueueOcrResult>;

  approveOcr(opts: ApproveOcrOpts): Promise<ApprovedChild[]>;
}

interface DaemonHandle {
  workflow: string;
  port: number;
  runPromise: Promise<void>;
}

async function waitForDaemons(
  workflow: string,
  dir: string,
  count: number,
  timeoutMs = 8000,
): Promise<number[]> {
  const start = Date.now();
  for (;;) {
    invalidateAliveDaemonsCache(workflow, dir);
    const alive = await findAliveDaemons(workflow, dir);
    if (alive.length >= count) return alive.slice(0, count).map((d) => d.port);
    if (Date.now() - start > timeoutMs) {
      throw new Error(
        `daemon '${workflow}' only registered ${alive.length}/${count} within ${timeoutMs}ms`,
      );
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

function listLogWorkflows(dir: string): string[] {
  const ldir = logsDir(dir);
  if (!existsSync(ldir)) return [];
  const names = new Set<string>();
  for (const file of readdirSync(ldir)) {
    const parsed = parseWorkflowDateFilename(file);
    if (parsed) names.add(parsed.workflow);
  }
  return [...names];
}

function readLogLines(workflow: string, dir: string): LogLine[] {
  const path = logFilePath(workflow, dateLocal(), dir);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as LogLine;
      } catch {
        return {} as LogLine;
      }
    });
}

export async function createDelegationRuntime(
  opts: CreateDelegationRuntimeOpts,
): Promise<DelegationRuntime> {
  const trackerDir = mkdtempSync(join(tmpdir(), "hrauto-delegation-"));
  clear();
  _resetRunRegistryForTests();
  _resetApprovalSignalRegistryForTests();

  const coordinator = createGateCoordinator();

  const workflows = new Map<string, DelegationWorkflow>();
  const instanceCounts = new Map<string, number>();
  for (const entry of opts.workflows) {
    const reg: WorkflowRegistration =
      "workflow" in entry ? entry : { workflow: entry };
    const wf =
      "config" in reg.workflow
        ? reg.workflow
        : makeGatedWorkflow(reg.workflow, coordinator);
    workflows.set(wf.config.name, wf);
    instanceCounts.set(wf.config.name, Math.max(1, reg.instances ?? 1));
  }

  const ocrState: StubOcrState = { rawRecords: [], roster: [] };
  if (opts.ocr) {
    const ocrWf = makeStubOcrWorkflow(ocrState, opts.ocr) as unknown as DelegationWorkflow;
    workflows.set(ocrWf.config.name, ocrWf);
    instanceCounts.set(ocrWf.config.name, 1);
  }

  const daemons: DaemonHandle[] = [];
  for (const wf of workflows.values()) {
    const count = instanceCounts.get(wf.config.name)!;
    const runPromises = Array.from({ length: count }, () =>
      runWorkflowDaemon(wf, {
        trackerDir,
        sessionLaunchFn: stubLaunch(),
        idleTimeoutMs: opts.idleTimeoutMs ?? 30_000,
        heartbeatIntervalMs: 40,
        commandPollIntervalMs: 40,
        lockHealIntervalMs: 100,
      }),
    );
    const ports = await waitForDaemons(wf.config.name, trackerDir, count);
    for (let i = 0; i < count; i++) {
      daemons.push({ workflow: wf.config.name, port: ports[i]!, runPromise: runPromises[i]! });
    }
  }

  const resolveWf = (workflow: DelegationWorkflow | string): DelegationWorkflow => {
    const name = typeof workflow === "string" ? workflow : workflow.config.name;
    const wf = workflows.get(name);
    if (!wf) throw new Error(`workflow '${name}' is not registered with this runtime`);
    return wf;
  };

  const enqueue: DelegationRuntime["enqueue"] = async (workflow, input, enqueueOpts) => {
    const wf = resolveWf(workflow);
    const existingRuntimeOptions =
      input && typeof (input as Record<string, unknown>).__runtimeOptions === "object"
        ? ((input as Record<string, unknown>).__runtimeOptions as Record<string, unknown>)
        : undefined;
    const item: GatedInput = {
      id: enqueueOpts?.itemId ?? input?.id ?? `item-${randomUUID().slice(0, 8)}`,
      ...(input ?? {}),
      ...(enqueueOpts?.renderAs === "operation" || existingRuntimeOptions
        ? {
            __runtimeOptions: {
              ...(existingRuntimeOptions ?? {}),
              ...(enqueueOpts?.renderAs === "operation" ? { rowShape: "operation-member" } : {}),
            },
          }
        : {}),
    } as GatedInput;
    const runId = (enqueueOpts?.runId ?? randomUUID()) as UUID;
    const [enqueued] = await enqueueItems<GatedInput>(
      wf.config.name,
      [item],
      (d) => d.id,
      trackerDir,
      [runId],
      enqueueOpts?.parentRunId ? [enqueueOpts.parentRunId] : undefined,
    );
    await Promise.all(
      daemons
        .filter((d) => d.workflow === wf.config.name)
        .map((d) =>
          fetch(`http://127.0.0.1:${d.port}/wake`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          }).catch(() => undefined),
        ),
    );
    return { runId, itemId: enqueued!.id };
  };

  const waitForEvent: DelegationRuntime["waitForEvent"] = (event, waitOpts) => {
    const want = waitOpts?.count ?? 1;
    const timeoutMs = waitOpts?.timeoutMs ?? 10_000;
    const start = Date.now();
    return new Promise<void>((resolve, reject) => {
      const tick = (): void => {
        let matches = 0;
        for (const name of listLogWorkflows(trackerDir)) {
          for (const line of readLogLines(name, trackerDir)) {
            if (line.event !== event) continue;
            if (waitOpts?.runId && line.runId !== waitOpts.runId) continue;
            if (waitOpts?.step && line.step !== waitOpts.step) continue;
            if (waitOpts?.occasion && line.occasion !== waitOpts.occasion) continue;
            if (waitOpts?.childWorkflow && line.childWorkflow !== waitOpts.childWorkflow) continue;
            matches++;
          }
        }
        if (matches >= want) {
          resolve();
          return;
        }
        if (Date.now() - start > timeoutMs) {
          reject(
            new Error(
              `waitForEvent("${event}"${
                waitOpts ? " " + JSON.stringify(waitOpts) : ""
              }) timed out after ${timeoutMs}ms (saw ${matches}/${want})`,
            ),
          );
          return;
        }
        setTimeout(tick, 25);
      };
      tick();
    });
  };

  const holdAll: DelegationRuntime["holdAll"] = (workflow, stage) => {
    coordinator.holdAll(resolveWf(workflow).config.name, stage);
  };
  const release: DelegationRuntime["release"] = (runId, stage) => {
    coordinator.release(runId, stage);
  };

  const cancel: DelegationRuntime["cancel"] = async (runId) => {
    const owner = findRunOwner(runId);
    if (!owner) {
      throw new Error(`cancel: no tracker row found for runId=${runId}`);
    }
    const r = await buildCancelRunningHandler(trackerDir)({
      workflow: owner,
      id: itemIdForRun(owner, runId) ?? runId,
      runId,
    });
    if (!r.ok) {
      throw new Error(`cancel(${runId}) rejected by control layer: ${r.error}`);
    }
  };

  const findRunOwner = (runId: string): string | undefined => {
    for (const name of listRowWorkflows()) {
      const rows = readTrackerRows(name);
      if (rows.some((row) => row.runId === runId)) return name;
    }
    return undefined;
  };

  const itemIdForRun = (workflow: string, runId: string): string | undefined => {
    for (const row of readTrackerRows(workflow)) {
      if (row.runId === runId) return row.id;
    }
    return undefined;
  };

  const readTrackerRows = (workflow: string): Array<{ id: string; runId?: string; parentRunId?: string }> => {
    const path = rowFilePath(workflow, dateLocal(), trackerDir);
    if (!existsSync(path)) return [];
    return readFileSync(path, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id: string; runId?: string; parentRunId?: string });
  };

  const listRowWorkflows = (): string[] => {
    const dir = rowsDir(trackerDir);
    if (!existsSync(dir)) return [];
    const names = new Set<string>();
    for (const file of readdirSync(dir)) {
      const parsed = parseWorkflowDateFilename(file);
      if (parsed) names.add(parsed.workflow);
    }
    return [...names];
  };

  const children: DelegationRuntime["children"] = async (parentRunId) => {
    const out: Array<{ workflow: string; runId: string; itemId: string }> = [];
    const seen = new Set<string>();
    for (const name of listRowWorkflows()) {
      for (const row of readTrackerRows(name)) {
        if (row.parentRunId === parentRunId && row.runId && !seen.has(row.runId)) {
          seen.add(row.runId);
          out.push({ workflow: name, runId: row.runId, itemId: row.id });
        }
      }
    }
    return out;
  };

  const dashboard: DelegationRuntime["dashboard"] = () => ({
    row: (workflow, runId) =>
      snapshotRow({ trackerDir, workflow, runId, workflowLabel: resolveLabel(workflow) }),
    groupAnchor: (workflow, parentRunId) =>
      snapshotGroupAnchor({ trackerDir, workflow, parentRunId, workflowLabel: resolveLabel(workflow) }),
    timeline: (workflow, runId) => readRowTimeline({ trackerDir, workflow, runId }),
  });
  const resolveLabel = (workflow: string): string =>
    workflows.get(workflow)?.config.label ?? workflow;

  const requireOcr = (method: string): void => {
    if (!opts.ocr) {
      throw new Error(
        `${method} requires the runtime to be created with the \`ocr\` option ` +
          `(createDelegationRuntime({ workflows, ocr: { formType } })).`,
      );
    }
  };

  const stubOcr: DelegationRuntime["stubOcr"] = (rawRecords, roster) => {
    requireOcr("stubOcr");
    ocrState.rawRecords = rawRecords.map((r) => ({ ...r }));
    ocrState.roster = roster
      ? roster.map((r) => ({ ...r }))
      : deriveRosterFromRawRecords(ocrState.rawRecords);
  };

  const enqueueOcr: DelegationRuntime["enqueueOcr"] = async (enqueueOcrOpts) => {
    requireOcr("enqueueOcr");
    const originalName =
      enqueueOcrOpts.originalName ??
      enqueueOcrOpts.fixturePath.split("/").pop() ??
      "oaths.pdf";
    const { pdfFileId, pdfPath, usedFixture } = await registerOcrPdf({
      trackerDir,
      fixturePath: enqueueOcrOpts.fixturePath,
      originalName,
    });
    const sessionId = enqueueOcrOpts.sessionId ?? `ocr-sess-${randomUUID().slice(0, 8)}`;
    const runId = (enqueueOcrOpts.runId ?? randomUUID()) as UUID;
    const ocrInput: OcrInput = {
      pdfPath,
      pdfOriginalName: originalName,
      pdfFileId,
      formType: opts.ocr!.formType ?? "oath",
      sessionId,
      rosterPath: join(trackerDir, "uploads", "roster.xlsx"),
      rosterMode: "existing",
      ...(enqueueOcrOpts.parentRunId ? { parentRunId: enqueueOcrOpts.parentRunId } : {}),
    };
    const uploadsDir = join(trackerDir, "uploads");
    if (!existsSync(uploadsDir)) {
      try {
        const { mkdirSync } = await import("node:fs");
        mkdirSync(uploadsDir, { recursive: true });
      } catch (ignored) { void ignored; }
    }
    try {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(ocrInput.rosterPath!, "");
    } catch (ignored) { void ignored; }
    await enqueue("ocr", ocrInput as unknown as Partial<GatedInput> & { id?: string }, {
      runId,
      itemId: sessionId,
      ...(enqueueOcrOpts.parentRunId ? { parentRunId: enqueueOcrOpts.parentRunId } : {}),
    });
    return { sessionId, runId, usedFixture };
  };

  const approveOcr: DelegationRuntime["approveOcr"] = async (approveOcrOpts) => {
    requireOcr("approveOcr");
    const targetSet = new Set<string>(
      approveOcrOpts.childWorkflows ??
        (approveOcrOpts.childWorkflow ? [approveOcrOpts.childWorkflow] : []),
    );
    if (targetSet.size === 0) {
      throw new Error(
        "approveOcr: pass `childWorkflows` (multi-target) or `childWorkflow` (single-target).",
      );
    }
    const enqueuedChildren: ApprovedChild[] = [];
    const handler = buildOcrApproveHandler({
      trackerDir,
      ensureDaemonsAndEnqueueOverride: async (workflow, inputs, deriveItemId, overrideOpts) => {
        const enqueued: Array<{ id: string; runId?: string }> = [];
        const shouldClaim = targetSet.has(workflow) && workflows.has(workflow);
        for (let i = 0; i < inputs.length; i++) {
          const itemId = deriveItemId(inputs[i], i);
          if (shouldClaim) {
            const { runId: childRunId } = await enqueue(
              workflow,
              inputs[i] as unknown as Partial<GatedInput> & { id?: string },
              {
                itemId,
                ...(overrideOpts?.parentRunId ? { parentRunId: overrideOpts.parentRunId } : {}),
                renderAs: "operation",
              },
            );
            enqueued.push({ id: itemId, runId: childRunId });
            enqueuedChildren.push({ workflow, itemId, runId: childRunId });
          } else {
            const childRunId = randomUUID();
            overrideOpts?.onPreEmitPending?.(inputs[i], childRunId, overrideOpts.parentRunId, itemId);
            enqueued.push({ id: itemId, runId: childRunId });
          }
        }
        return { enqueued };
      },
    });
    const res = await handler({
      sessionId: approveOcrOpts.sessionId,
      runId: approveOcrOpts.runId,
      records: approveOcrOpts.records,
    });
    if (res.kind !== "completed") {
      throw new Error(
        `approveOcr: approve route returned ${res.kind}: ${JSON.stringify(res.value)}`,
      );
    }
    const body = res.value as { ok: true; fannedOut: Array<{ workflow: string; itemId: string }> };
    const expected = body.fannedOut.filter(
      (f) => targetSet.has(f.workflow) && workflows.has(f.workflow),
    ).length;
    const start = Date.now();
    while (enqueuedChildren.length < expected) {
      if (Date.now() - start > 10_000) {
        throw new Error(
          `approveOcr: only ${enqueuedChildren.length}/${expected} children enqueued within 10s ` +
            `(targets=${[...targetSet].join(",")})`,
        );
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    return enqueuedChildren;
  };

  const postDaemon = (port: number, route: string, body: Record<string, unknown>): Promise<void> =>
    fetch(`http://127.0.0.1:${port}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(() => undefined)
      .catch(() => undefined);

  const daemonsOf: DelegationRuntime["daemons"] = async (workflow) => {
    const name = resolveWf(workflow).config.name;
    invalidateAliveDaemonsCache(name, trackerDir);
    const alive = await findAliveDaemons(name, trackerDir);
    return alive.map((d) => ({ port: d.port, instanceId: d.instanceId }));
  };

  const wake: DelegationRuntime["wake"] = async (workflow) => {
    const alive = await daemonsOf(workflow);
    await Promise.all(alive.map((d) => postDaemon(d.port, "/wake", {})));
  };

  const stopAll: DelegationRuntime["stopAll"] = async (workflow, stopOpts) => {
    const alive = await daemonsOf(workflow);
    await Promise.all(
      alive.map((d) => postDaemon(d.port, "/stop", { force: stopOpts?.force ?? false })),
    );
  };

  const stopInstance: DelegationRuntime["stopInstance"] = async (workflow, stopOpts) => {
    const alive = await daemonsOf(workflow);
    if (alive.length === 0) {
      throw new Error(
        `stopInstance: no alive daemon for '${resolveWf(workflow).config.name}'`,
      );
    }
    let target = alive[0]!;
    if (stopOpts?.holdingRunId) {
      for (const d of alive) {
        const status = (await fetch(`http://127.0.0.1:${d.port}/status`)
          .then((r) => r.json())
          .catch(() => null)) as { inFlightRunId?: string } | null;
        if (status?.inFlightRunId === stopOpts.holdingRunId) {
          target = d;
          break;
        }
      }
    }
    await postDaemon(target.port, "/stop", { reassign: stopOpts?.reassign ?? true });
    return target;
  };

  let cleanedUp = false;
  const cleanup: DelegationRuntime["cleanup"] = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    for (const d of daemons) {
      await fetch(`http://127.0.0.1:${d.port}/stop`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }).catch(() => undefined);
    }
    await Promise.allSettled(daemons.map((d) => d.runPromise));
    try {
      closeStateDbForTests(trackerDir);
    } catch (ignored) { void ignored; }
    try {
      rmSync(trackerDir, { recursive: true, force: true });
    } catch (ignored) { void ignored; }
  };

  return {
    trackerDir,
    workflows,
    enqueue,
    waitForEvent,
    holdAll,
    release,
    cancel,
    children,
    dashboard,
    cleanup,
    daemons: daemonsOf,
    wake,
    stopAll,
    stopInstance,
    stubOcr,
    enqueueOcr,
    approveOcr,
  };
}

export {
  createGateCoordinator,
  makeGatedWorkflow,
  type GateCoordinator,
  type GatedWorkflowSpec,
  type GatedInput,
} from "./scenario-handler.js";

export { readQueueStateIncludingTerminals };

import { describe, it, beforeEach, afterEach } from "vitest";
import { strict as assert } from "node:assert";
import { mkdtempSync, mkdirSync, rmSync, appendFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { rowFilePath, rowsDir, sessionFilePath, sessionsDir } from "@hr-automation/tracker/paths";
import type { Server } from "http";
import { once } from "node:events";
import { createDashboardServer } from "@hr-automation/server/listener";
import {
  filterEventsForRun,
  resolveInstanceForRun,
  resolveInstanceForOperationCoordinator,
} from "@hr-automation/tracker/dashboard/session-state";
import type { SessionEvent } from "@hr-automation/tracker/session-events";
import { dateLocal, type TrackerEntry } from "@hr-automation/tracker/jsonl";

async function listeningPort(server: Server): Promise<number> {
  if (!server.listening) await once(server, "listening");
  return (server.address() as { port: number }).port;
}

function appendEvent(dir: string, event: Record<string, unknown> & { timestamp?: string }): void {
  const tsStr = typeof event.timestamp === "string" ? event.timestamp : new Date().toISOString();
  const day = dateLocal(new Date(tsStr));
  mkdirSync(sessionsDir(dir), { recursive: true });
  appendFileSync(sessionFilePath(day, dir), JSON.stringify(event) + "\n");
}

function appendTrackerEntry(dir: string, workflow: string, date: string, entry: TrackerEntry): void {
  mkdirSync(rowsDir(dir), { recursive: true });
  appendFileSync(rowFilePath(workflow, date, dir), JSON.stringify(entry) + "\n");
}

async function collectSSE(
  url: string,
  opts: { stopAfter: number; timeoutMs: number },
): Promise<string[]> {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(opts.timeoutMs)]);
  const messages: string[] = [];
  try {
    const res = await fetch(url, { signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    while (messages.length < opts.stopAfter) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      let splitAt = buffered.indexOf("\n\n");
      while (splitAt >= 0 && messages.length < opts.stopAfter) {
        const block = buffered.slice(0, splitAt);
        buffered = buffered.slice(splitAt + 2);
        const dataLine = block.split("\n").find((l) => l.startsWith("data: "));
        if (dataLine) {
          const envelope = JSON.parse(dataLine.slice(6)) as { sub: string; data: unknown; event?: string };
          messages.push(JSON.stringify(envelope.data));
        }
        splitAt = buffered.indexOf("\n\n");
      }
    }
  } catch (ignored) { void ignored; } finally {
    controller.abort();
  }
  return messages;
}

function trackerEntry(runId: string, instance?: string, timestamp: string = "2026-04-23T10:00:00Z"): TrackerEntry {
  return {
    workflow: "onboarding",
    timestamp,
    id: "alice@example.com",
    runId,
    status: "running",
    data: instance ? { instance } : {},
  };
}

function ev(partial: Record<string, unknown>): SessionEvent {
  return {
    pid: 1234,
    timestamp: "2026-04-23T10:00:00Z",
    workflowInstance: "Onboarding 1",
    ...partial,
  } as unknown as SessionEvent;
}

describe("resolveInstanceForRun", () => {
  it("returns instance from the matching tracker entry", () => {
    const trackers = [
      trackerEntry("A", "Onboarding 1"),
      trackerEntry("B", "Onboarding 2"),
    ];
    assert.equal(resolveInstanceForRun(trackers, "B"), "Onboarding 2");
  });

  it("returns undefined when no tracker entry matches", () => {
    assert.equal(resolveInstanceForRun([trackerEntry("A", "X")], "B"), undefined);
  });

  it("returns undefined when the entry lacks data.instance", () => {
    assert.equal(resolveInstanceForRun([trackerEntry("A")], "A"), undefined);
  });

  it("returns undefined for an empty runId", () => {
    assert.equal(resolveInstanceForRun([trackerEntry("A", "X")], ""), undefined);
  });
});

describe("filterEventsForRun", () => {
  it("returns events directly matching runId", () => {
    const events: SessionEvent[] = [
      ev({ type: "item_start", runId: "A", timestamp: "2026-04-23T10:00:01Z", currentItemId: "alice@example.com" }),
      ev({ type: "item_start", runId: "B", timestamp: "2026-04-23T10:00:02Z", currentItemId: "bob@example.com" }),
    ];
    const out = filterEventsForRun(events, [trackerEntry("A")], "A");
    assert.equal(out.length, 1);
    assert.equal(out[0].runId, "A");
  });

  it("pulls batch-scope events (no runId) via matching workflowInstance", () => {
    const events: SessionEvent[] = [
      ev({ type: "workflow_start", timestamp: "2026-04-23T10:00:00Z", workflowInstance: "Onboarding 1" }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:00:01Z", workflowInstance: "Onboarding 1", sessionId: "s1", browserId: "b1", system: "crm" }),
      ev({ type: "auth_start", timestamp: "2026-04-23T10:00:02Z", workflowInstance: "Onboarding 1", browserId: "b1", system: "crm" }),
      ev({ type: "item_start", runId: "A", timestamp: "2026-04-23T10:00:03Z", workflowInstance: "Onboarding 1", currentItemId: "alice@example.com" }),
    ];
    const out = filterEventsForRun(events, [trackerEntry("A", "Onboarding 1")], "A");
    assert.equal(out.length, 4);
    assert.deepEqual(
      out.map((e) => e.type),
      ["workflow_start", "browser_launch", "auth_start", "item_start"],
    );
  });

  it("isolates daemon-processed batches by workflowInstance, not pid", () => {
    const events: SessionEvent[] = [
      ev({ pid: 7777, type: "workflow_start", timestamp: "2026-04-23T10:00:00Z", workflowInstance: "Onboarding 1" }),
      ev({ pid: 7777, type: "browser_launch", timestamp: "2026-04-23T10:00:01Z", workflowInstance: "Onboarding 1", sessionId: "s1", browserId: "b1", system: "crm" }),
      ev({ pid: 7777, type: "item_start", runId: "A", timestamp: "2026-04-23T10:00:02Z", workflowInstance: "Onboarding 1", currentItemId: "alice@example.com" }),
      ev({ pid: 7777, type: "workflow_start", timestamp: "2026-04-23T10:10:00Z", workflowInstance: "Onboarding 2" }),
      ev({ pid: 7777, type: "browser_launch", timestamp: "2026-04-23T10:10:01Z", workflowInstance: "Onboarding 2", sessionId: "s2", browserId: "b2", system: "crm" }),
      ev({ pid: 7777, type: "item_start", runId: "B", timestamp: "2026-04-23T10:10:02Z", workflowInstance: "Onboarding 2", currentItemId: "bob@example.com" }),
    ];
    const trackers = [
      trackerEntry("A", "Onboarding 1"),
      trackerEntry("B", "Onboarding 2"),
    ];

    const out = filterEventsForRun(events, trackers, "B");
    assert.equal(out.length, 3);
    for (const e of out) assert.equal(e.workflowInstance, "Onboarding 2");
  });

  it("degrades to primary-only when no tracker entry is present", () => {
    const events: SessionEvent[] = [
      ev({ type: "item_start", runId: "A", timestamp: "2026-04-23T10:00:01Z", workflowInstance: "Onboarding 1", currentItemId: "alice@example.com" }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:00:00Z", workflowInstance: "Onboarding 1", sessionId: "s1", browserId: "b1", system: "crm" }),
    ];
    const out = filterEventsForRun(events, [], "A");
    assert.equal(out.length, 1);
    assert.equal(out[0].runId, "A");
  });

  it("degrades to primary-only when tracker entry lacks data.instance", () => {
    const events: SessionEvent[] = [
      ev({ type: "item_start", runId: "A", timestamp: "2026-04-23T10:00:01Z", workflowInstance: "Onboarding 1", currentItemId: "alice@example.com" }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:00:00Z", workflowInstance: "Onboarding 1", sessionId: "s1", browserId: "b1", system: "crm" }),
    ];
    const out = filterEventsForRun(events, [trackerEntry("A")], "A");
    assert.equal(out.length, 1);
    assert.equal(out[0].runId, "A");
  });

  it("isolates items within a single daemon instance via time window", () => {
    const events: SessionEvent[] = [
      ev({ type: "workflow_start", timestamp: "2026-04-23T10:00:00Z", workflowInstance: "Separation 1" }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:00:10Z", workflowInstance: "Separation 1", sessionId: "s1", browserId: "b1", system: "kuali" }),
      ev({ type: "auth_start", timestamp: "2026-04-23T10:00:30Z", workflowInstance: "Separation 1", browserId: "b1", system: "kuali" }),
      ev({ type: "item_start", runId: "A", timestamp: "2026-04-23T10:01:00Z", workflowInstance: "Separation 1", currentItemId: "3924" }),
      ev({ type: "item_complete", runId: "A", timestamp: "2026-04-23T10:05:00Z", workflowInstance: "Separation 1", currentItemId: "3924" }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:07:00Z", workflowInstance: "Separation 1", sessionId: "s2", browserId: "b2", system: "kuali" }),
      ev({ type: "item_start", runId: "B", timestamp: "2026-04-23T10:11:00Z", workflowInstance: "Separation 1", currentItemId: "3927" }),
      ev({ type: "item_complete", runId: "B", timestamp: "2026-04-23T10:15:00Z", workflowInstance: "Separation 1", currentItemId: "3927" }),
    ];
    const trackers = [
      trackerEntry("A", "Separation 1", "2026-04-23T10:00:00Z"),
      trackerEntry("A", "Separation 1", "2026-04-23T10:05:00Z"),
      trackerEntry("B", "Separation 1", "2026-04-23T10:11:00Z"),
      trackerEntry("B", "Separation 1", "2026-04-23T10:15:00Z"),
    ];

    const outA = filterEventsForRun(events, trackers, "A", Date.parse("2026-04-23T10:06:00Z"));
    assert.deepEqual(
      outA.map((e) => ({ type: e.type, runId: e.runId ?? null, ts: e.timestamp })),
      [
        { type: "workflow_start", runId: null, ts: "2026-04-23T10:00:00Z" },
        { type: "browser_launch", runId: null, ts: "2026-04-23T10:00:10Z" },
        { type: "auth_start", runId: null, ts: "2026-04-23T10:00:30Z" },
        { type: "item_start", runId: "A", ts: "2026-04-23T10:01:00Z" },
        { type: "item_complete", runId: "A", ts: "2026-04-23T10:05:00Z" },
      ],
    );

    const outB = filterEventsForRun(events, trackers, "B", Date.parse("2026-04-23T10:16:00Z"));
    assert.deepEqual(
      outB.map((e) => ({ type: e.type, runId: e.runId ?? null, ts: e.timestamp })),
      [
        { type: "item_start", runId: "B", ts: "2026-04-23T10:11:00Z" },
        { type: "item_complete", runId: "B", ts: "2026-04-23T10:15:00Z" },
      ],
    );
  });

  it("extends run window to now for in-progress items (no terminal tracker entry)", () => {
    const events: SessionEvent[] = [
      ev({ type: "auth_start", timestamp: "2026-04-23T10:00:00Z", workflowInstance: "Separation 1", browserId: "b1", system: "kuali" }),
      ev({ type: "item_start", runId: "A", timestamp: "2026-04-23T10:01:00Z", workflowInstance: "Separation 1", currentItemId: "3927" }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:02:00Z", workflowInstance: "Separation 1", sessionId: "s1", browserId: "b2", system: "kuali" }),
    ];
    const trackers = [trackerEntry("A", "Separation 1", "2026-04-23T10:00:00Z")];

    const out = filterEventsForRun(events, trackers, "A", Date.parse("2026-04-23T10:03:00Z"));
    assert.equal(out.length, 3);
    assert.deepEqual(out.map((e) => e.type), ["auth_start", "item_start", "browser_launch"]);
  });

  it("excludes orphan events after runEndFallback for a completed run", () => {
    const events: SessionEvent[] = [
      ev({ type: "item_start", runId: "A", timestamp: "2026-04-23T10:01:00Z", workflowInstance: "Separation 1", currentItemId: "3924" }),
      ev({ type: "item_complete", runId: "A", timestamp: "2026-04-23T10:05:00Z", workflowInstance: "Separation 1", currentItemId: "3924" }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:07:00Z", workflowInstance: "Separation 1", sessionId: "s1", browserId: "b1", system: "kuali" }),
    ];
    const trackers = [
      trackerEntry("A", "Separation 1", "2026-04-23T10:01:00Z"),
      trackerEntry("A", "Separation 1", "2026-04-23T10:05:00Z"),
    ];

    const out = filterEventsForRun(events, trackers, "A", Date.parse("2026-04-23T10:06:00Z"));
    assert.equal(out.length, 2);
    assert.deepEqual(out.map((e) => e.type), ["item_start", "item_complete"]);
  });
});

function coordinatorEntry(
  coordinatorRunId: string,
  timestamp: string = "2026-04-23T10:00:00Z",
): TrackerEntry {
  return {
    workflow: "separations",
    timestamp,
    id: `input-run-${coordinatorRunId.slice(0, 8)}`,
    runId: coordinatorRunId,
    status: "pending",
    data: { archetype: "operation", queueRowKind: "person" },
  };
}

function memberEntry(
  memberRunId: string,
  parentRunId: string,
  instance: string,
  timestamp: string = "2026-04-23T10:01:00Z",
): TrackerEntry {
  return {
    workflow: "separations",
    timestamp,
    id: "alice@example.com",
    runId: memberRunId,
    parentRunId,
    status: "running",
    data: { archetype: "operation-member", instance },
  };
}

describe("resolveInstanceForOperationCoordinator", () => {
  it("returns undefined when coordinator has no direct instance and no children", () => {
    const trackers = [coordinatorEntry("COORD-1")];
    assert.equal(resolveInstanceForOperationCoordinator(trackers, "COORD-1"), undefined);
  });

  it("returns the direct instance when the coordinator row carries data.instance", () => {
    const trackers = [
      { ...coordinatorEntry("COORD-1"), data: { archetype: "operation", instance: "Separations 1" } },
    ];
    assert.equal(resolveInstanceForOperationCoordinator(trackers, "COORD-1"), "Separations 1");
  });

  it("falls back to a child member's instance when coordinator lacks data.instance", () => {
    const trackers = [
      coordinatorEntry("COORD-1"),
      memberEntry("MEMBER-A", "COORD-1", "Separations 1"),
      memberEntry("MEMBER-B", "COORD-1", "Separations 1"),
    ];
    assert.equal(resolveInstanceForOperationCoordinator(trackers, "COORD-1"), "Separations 1");
  });

  it("does not cross-contaminate: returns undefined for a sibling coordinator", () => {
    const trackers = [
      coordinatorEntry("COORD-1"),
      coordinatorEntry("COORD-2"),
      memberEntry("MEMBER-A", "COORD-1", "Separations 1"),
    ];
    assert.equal(resolveInstanceForOperationCoordinator(trackers, "COORD-2"), undefined);
    assert.equal(resolveInstanceForOperationCoordinator(trackers, "COORD-1"), "Separations 1");
  });

  it("a normal member run still resolves its own instance directly", () => {
    const trackers = [
      coordinatorEntry("COORD-1"),
      memberEntry("MEMBER-A", "COORD-1", "Separations 1"),
    ];
    assert.equal(resolveInstanceForOperationCoordinator(trackers, "MEMBER-A"), "Separations 1");
  });
});

describe("filterEventsForRun — operation coordinator lifecycle attribution", () => {
  it("attributes daemon lifecycle events to the coordinator via child instance fallback", () => {
    const coordinatorRunId = "COORD-1";
    const memberRunId = "MEMBER-A";
    const instance = "Separations 1";

    const events: SessionEvent[] = [
      ev({ type: "workflow_start", timestamp: "2026-04-23T10:00:00Z", workflowInstance: instance }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:00:05Z", workflowInstance: instance, sessionId: "s1", browserId: "b1", system: "kuali" }),
      ev({ type: "auth_start", timestamp: "2026-04-23T10:00:10Z", workflowInstance: instance, browserId: "b1", system: "kuali" }),
      ev({ type: "auth_complete", timestamp: "2026-04-23T10:00:30Z", workflowInstance: instance, browserId: "b1", system: "kuali" }),
      ev({ type: "item_start", runId: memberRunId, timestamp: "2026-04-23T10:01:00Z", workflowInstance: instance, currentItemId: "alice@example.com" }),
      ev({ type: "item_complete", runId: memberRunId, timestamp: "2026-04-23T10:05:00Z", workflowInstance: instance, currentItemId: "alice@example.com" }),
    ];

    const trackers: TrackerEntry[] = [
      coordinatorEntry(coordinatorRunId, "2026-04-23T10:00:00Z"),
      memberEntry(memberRunId, coordinatorRunId, instance, "2026-04-23T10:01:00Z"),
      { ...memberEntry(memberRunId, coordinatorRunId, instance, "2026-04-23T10:05:00Z"), status: "done" },
    ];

    const outCoordinator = filterEventsForRun(
      events,
      trackers,
      coordinatorRunId,
      Date.parse("2026-04-23T10:06:00Z"),
    );

    assert.deepEqual(
      outCoordinator.map((e) => ({ type: e.type, runId: (e.runId as string | undefined) ?? null })),
      [
        { type: "workflow_start", runId: null },
        { type: "browser_launch", runId: null },
        { type: "auth_start", runId: null },
        { type: "auth_complete", runId: null },
        { type: "item_start", runId: "MEMBER-A" },
      ],
    );
  });

  it("keeps the coordinator window open past a completed member (daemon-scope event lands after the done member row)", () => {
    const coordinatorRunId = "COORD-1";
    const memberRunId = "MEMBER-A";
    const instance = "Separations 1";

    const events: SessionEvent[] = [
      ev({ type: "workflow_start", timestamp: "2026-04-23T10:00:00Z", workflowInstance: instance }),
      ev({ type: "item_start", runId: memberRunId, timestamp: "2026-04-23T10:01:00Z", workflowInstance: instance, currentItemId: "alice@example.com" }),
      ev({ type: "item_complete", runId: memberRunId, timestamp: "2026-04-23T10:05:00Z", workflowInstance: instance, currentItemId: "alice@example.com" }),
      ev({ type: "browser_health", timestamp: "2026-04-23T10:05:30Z", workflowInstance: instance, browserId: "b1", system: "kuali", data: { status: "healthy" } }),
    ];

    const trackers: TrackerEntry[] = [
      coordinatorEntry(coordinatorRunId, "2026-04-23T10:00:00Z"),
      memberEntry(memberRunId, coordinatorRunId, instance, "2026-04-23T10:01:00Z"),
      { ...memberEntry(memberRunId, coordinatorRunId, instance, "2026-04-23T10:05:00Z"), status: "done" },
    ];

    const out = filterEventsForRun(
      events,
      trackers,
      coordinatorRunId,
      Date.parse("2026-04-23T10:06:00Z"),
    );
    const types = out.map((e) => e.type);
    assert.ok(
      types.includes("browser_health"),
      `coordinator window must stay open past a completed member to include the later daemon-scope browser_health event (got: ${JSON.stringify(types)})`,
    );
    assert.ok(types.includes("item_start"), "member item_start should remain on the coordinator view");
  });

  it("operation-member rows get only their own item events — no lifecycle bleed", () => {
    const coordinatorRunId = "COORD-1";
    const memberRunId = "MEMBER-A";
    const instance = "Separations 1";

    const events: SessionEvent[] = [
      ev({ type: "workflow_start", timestamp: "2026-04-23T10:00:00Z", workflowInstance: instance }),
      ev({ type: "browser_launch", timestamp: "2026-04-23T10:00:05Z", workflowInstance: instance, sessionId: "s1", browserId: "b1", system: "kuali" }),
      ev({ type: "item_start", runId: memberRunId, timestamp: "2026-04-23T10:01:00Z", workflowInstance: instance, currentItemId: "alice@example.com" }),
      ev({ type: "item_complete", runId: memberRunId, timestamp: "2026-04-23T10:05:00Z", workflowInstance: instance, currentItemId: "alice@example.com" }),
    ];

    const trackers: TrackerEntry[] = [
      coordinatorEntry(coordinatorRunId, "2026-04-23T10:00:00Z"),
      memberEntry(memberRunId, coordinatorRunId, instance, "2026-04-23T10:01:00Z"),
      { ...memberEntry(memberRunId, coordinatorRunId, instance, "2026-04-23T10:05:00Z"), status: "done" },
    ];

    const outMember = filterEventsForRun(
      events,
      trackers,
      memberRunId,
      Date.parse("2026-04-23T10:06:00Z"),
    );

    assert.deepEqual(
      outMember.map((e) => ({ type: e.type, runId: (e.runId as string | undefined) ?? null })),
      [
        { type: "item_start", runId: memberRunId },
        { type: "item_complete", runId: memberRunId },
      ],
    );
  });
});

describe("/events/run-events operation coordinator SSE (HTTP)", () => {
  let tmp: string;
  let server: Server | undefined;
  let port: number;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "run-events-coord-"));
  });

  afterEach(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
    if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
  });

  it("streams daemon lifecycle events for the coordinator runId via child instance fallback", async () => {
    const today = dateLocal();
    const tsBase = `${today}T10:00:0`;
    const coordinatorRunId = "coord-run-id-1234";
    const memberRunId = "member-run-id-5678";
    const coordinatorItemId = `input-run-${coordinatorRunId.slice(0, 8)}`;
    const instance = "Separations 1";

    const coordEntry: TrackerEntry = {
      workflow: "separations",
      timestamp: `${tsBase}0Z`,
      id: coordinatorItemId,
      runId: coordinatorRunId,
      status: "pending",
      data: { archetype: "operation", queueRowKind: "person" },
    };
    const membEntry: TrackerEntry = {
      workflow: "separations",
      timestamp: `${tsBase}3Z`,
      id: "alice@example.com",
      runId: memberRunId,
      parentRunId: coordinatorRunId,
      status: "running",
      data: { archetype: "operation-member", instance },
    };

    appendTrackerEntry(tmp, "separations", today, coordEntry);
    appendTrackerEntry(tmp, "separations", today, membEntry);

    appendEvent(tmp, { type: "workflow_start", timestamp: `${tsBase}0Z`, pid: 9999, workflowInstance: instance });
    appendEvent(tmp, { type: "browser_launch", timestamp: `${tsBase}1Z`, pid: 9999, workflowInstance: instance, sessionId: "s1", browserId: "b1", system: "kuali" });
    appendEvent(tmp, { type: "auth_start", timestamp: `${tsBase}2Z`, pid: 9999, workflowInstance: instance, browserId: "b1", system: "kuali" });
    appendEvent(tmp, { type: "item_start", timestamp: `${tsBase}3Z`, pid: 9999, workflowInstance: instance, runId: memberRunId, currentItemId: "alice@example.com" });

    server = createDashboardServer({ port: 0, dir: tmp, noClean: true });
    port = await listeningPort(server);

    const hubSubs = encodeURIComponent(
      JSON.stringify([{
        id: "s1",
        topic: "runEvents",
        params: { workflow: "separations", id: coordinatorItemId, runId: coordinatorRunId, date: today },
      }]),
    );
    const messages = await collectSSE(
      `http://localhost:${port}/events/hub?subs=${hubSubs}`,
      { stopAfter: 1, timeoutMs: 1500 },
    );
    const data = messages.map((m) => JSON.parse(m)).flat();

    assert.ok(data.length >= 4, `expected ≥4 events, got ${data.length}: ${JSON.stringify(data.map((e: {type: string}) => e.type))}`);
    const types = (data as Array<{type: string}>).map((e) => e.type).sort();
    assert.ok(types.includes("workflow_start"), "coordinator SSE must include workflow_start");
    assert.ok(types.includes("browser_launch"), "coordinator SSE must include browser_launch");
    assert.ok(types.includes("auth_start"), "coordinator SSE must include auth_start");
    assert.ok(types.includes("item_start"), "coordinator SSE must include the member item_start");
  });
});

describe("/events/run-events instance-based fallback (HTTP)", () => {
  let tmp: string;
  let server: Server | undefined;
  let port: number;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "run-events-inst-"));
  });

  afterEach(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
    if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
  });

  it("streams batch-scope events attributed via workflowInstance", async () => {
    const today = dateLocal();
    const tsBase = `${today}T10:00:0`;
    appendTrackerEntry(tmp, "onboarding", today, trackerEntry("A", "Onboarding 1"));

    appendEvent(tmp, { type: "workflow_start", timestamp: `${tsBase}0Z`, pid: 1234, workflowInstance: "Onboarding 1" });
    appendEvent(tmp, { type: "browser_launch", timestamp: `${tsBase}1Z`, pid: 1234, workflowInstance: "Onboarding 1", sessionId: "s1", browserId: "b1", system: "crm" });
    appendEvent(tmp, { type: "auth_start", timestamp: `${tsBase}2Z`, pid: 1234, workflowInstance: "Onboarding 1", browserId: "b1", system: "crm" });
    appendEvent(tmp, { type: "item_start", timestamp: `${tsBase}3Z`, pid: 1234, workflowInstance: "Onboarding 1", runId: "A", currentItemId: "alice@example.com" });
    appendEvent(tmp, { type: "browser_launch", timestamp: `${tsBase}4Z`, pid: 1234, workflowInstance: "Onboarding 2", sessionId: "s2", browserId: "b2", system: "ucpath" });

    server = createDashboardServer({ port: 0, dir: tmp, noClean: true });
    port = await listeningPort(server);

    const hubSubs = encodeURIComponent(
      JSON.stringify([{ id: "s1", topic: "runEvents", params: { workflow: "onboarding", id: "alice@example.com", runId: "A", date: today } }]),
    );
    const messages = await collectSSE(
      `http://localhost:${port}/events/hub?subs=${hubSubs}`,
      { stopAfter: 1, timeoutMs: 1500 },
    );
    const data = messages.map((m) => JSON.parse(m)).flat();

    assert.equal(data.length, 4);
    const types = data.map((e: { type: string }) => e.type).sort();
    assert.deepEqual(types, ["auth_start", "browser_launch", "item_start", "workflow_start"]);
    for (const e of data) {
      assert.equal((e as { workflowInstance: string }).workflowInstance, "Onboarding 1");
    }
  });
});

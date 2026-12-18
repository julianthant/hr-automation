import { describe, it } from "vitest";
import assert from "node:assert/strict";

import { mergeDisplayItems } from "../../../apps/dashboard/src/components/log-panel/LogStream.js";
import type { LogEntry, RunEvent } from "../../../apps/dashboard/src/components/shared/types.js";

function log(partial: Partial<LogEntry> & { ts: string }): LogEntry & { count: number } {
  return {
    workflow: "onboarding",
    itemId: "alice@example.com",
    runId: "run-1",
    level: "step",
    message: "Phase: extraction",
    count: 1,
    ...partial,
  };
}

function event(partial: Partial<RunEvent> & { type: RunEvent["type"]; timestamp: string }): RunEvent {
  return { runId: "run-1", ...partial };
}

describe("mergeDisplayItems", () => {
  it("drops step_change events from the merged stream", () => {
    const merged = mergeDisplayItems(
      [log({ ts: "2026-05-15T12:00:00.000Z", message: "Phase: extraction" })],
      [event({ type: "step_change", timestamp: "2026-05-15T12:00:00.001Z", currentStep: "extraction" })],
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.kind, "log");
  });

  it("drops daemon_phase events from the merged stream (USR-002)", () => {
    const merged = mergeDisplayItems(
      [log({ ts: "2026-05-15T12:00:00.000Z", message: "Phase: extraction" })],
      [
        event({ type: "daemon_phase", timestamp: "2026-05-15T11:59:59.000Z" }),
        event({ type: "daemon_phase", timestamp: "2026-05-15T12:00:00.500Z" }),
        event({ type: "daemon_phase", timestamp: "2026-05-15T12:00:01.000Z" }),
      ],
    );
    const daemonPhaseItems = merged.filter(
      (m) => m.kind === "event" && m.entry.type === "daemon_phase",
    );
    assert.equal(
      daemonPhaseItems.length,
      0,
      "daemon_phase events must be absent from the merged Logs stream",
    );
  });

  it("drops daemon_phase even when mixed with other events (USR-002)", () => {
    const merged = mergeDisplayItems(
      [],
      [
        event({ type: "daemon_phase", timestamp: "2026-05-15T12:00:00.000Z" }),
        event({ type: "auth_complete", timestamp: "2026-05-15T12:00:00.001Z", system: "ucpath" }),
        event({ type: "daemon_phase", timestamp: "2026-05-15T12:00:01.000Z" }),
        event({ type: "screenshot", timestamp: "2026-05-15T12:00:02.000Z", screenshotKind: "form" }),
        event({ type: "daemon_phase", timestamp: "2026-05-15T12:00:03.000Z" }),
      ],
    );
    const types = merged.map((m) => (m.kind === "event" ? m.entry.type : "log"));
    assert.deepEqual(
      types,
      ["auth_complete", "screenshot"],
      "only non-dropped events survive; daemon_phase absent",
    );
  });

  it("keeps non-step_change events (e.g. screenshot, auth) in the merge", () => {
    const merged = mergeDisplayItems(
      [log({ ts: "2026-05-15T12:00:00.000Z" })],
      [
        event({ type: "step_change", timestamp: "2026-05-15T12:00:00.001Z", currentStep: "extraction" }),
        event({ type: "auth_complete", timestamp: "2026-05-15T12:00:01.000Z", system: "ucpath" }),
      ],
    );
    const kinds = merged.map((m) => (m.kind === "event" ? `event:${m.entry.type}` : "log"));
    assert.deepEqual(kinds, ["log", "event:auth_complete"]);
  });

  it("preserves chronological interleaving of the surviving items", () => {
    const merged = mergeDisplayItems(
      [
        log({ ts: "2026-05-15T12:00:00.000Z" }),
        log({ ts: "2026-05-15T12:00:02.000Z", message: "Phase done: extraction" }),
      ],
      [event({ type: "screenshot", timestamp: "2026-05-15T12:00:01.000Z", screenshotKind: "form" })],
    );
    assert.deepEqual(
      merged.map((m) => (m.kind === "event" ? "event" : "log")),
      ["log", "event", "log"],
    );
  });
});

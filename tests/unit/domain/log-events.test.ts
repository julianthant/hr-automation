import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { normalizeLogEvent, type LogEventName } from "@hr-automation/domain/log-events";

describe("structured log events", () => {
  it("keeps a readable message while preserving structured fields", () => {
    assert.deepEqual(
      normalizeLogEvent({
        level: "waiting",
        message: "Waiting for Duo approval",
        category: "auth",
        occasion: "waiting",
        subject: "Oath Signature EID 00123456",
        system: "ucpath",
        step: "ucpath-auth",
        attempt: 1,
      }),
      {
        level: "waiting",
        message: "Waiting for Duo approval",
        category: "auth",
        occasion: "waiting",
        subject: "Oath Signature EID 00123456",
        system: "ucpath",
        step: "ucpath-auth",
        attempt: 1,
      },
    );
  });

  it("preserves the stable `event` name + `count` fields (Tier-1 harness contract)", () => {
    assert.deepEqual(
      normalizeLogEvent({
        level: "step",
        message: "Delegating 3 person-lookup child run(s)",
        category: "delegation",
        occasion: "started",
        event: "delegation:children-spawned",
        childWorkflow: "person-lookup",
        count: 3,
      }),
      {
        level: "step",
        message: "Delegating 3 person-lookup child run(s)",
        category: "delegation",
        occasion: "started",
        event: "delegation:children-spawned",
        childWorkflow: "person-lookup",
        count: 3,
      },
    );
  });

  it("the closed event-name set is the documented contract (renaming is breaking)", () => {
    const names: LogEventName[] = [
      "delegation:children-spawned",
      "step:start",
      "step:done",
      "ocr:awaiting-approval",
      "ocr:review-complete",
      "cancel:requested",
      "run:terminal",
      "operation:created",
      "operation:ocr-status",
      "operation:approved",
      "operation:discarded",
    ];
    assert.equal(new Set(names).size, 11, "expected 11 distinct stable event names");
  });
});

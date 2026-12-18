import { describe, it, beforeEach, afterEach } from "vitest";
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, existsSync, appendFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { withLogContext, setLogRunId } from "@hr-automation/tracker/log";
import { emitStepChange, readSessionEvents, type SessionEvent } from "@hr-automation/tracker/session-events";
import { dateLocal } from "@hr-automation/tracker/jsonl";
import { logFilePath, logsDir } from "@hr-automation/tracker/paths";

const today = () => dateLocal();

describe("emitStepChange always emits a step_change session event", () => {
  let tmp: string;
  beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), "step-emit-")); });
  afterEach(() => { if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true }); });

  function appendStepLog(workflow: string, runId: string, step: string, ts: string): void {
    mkdirSync(logsDir(tmp), { recursive: true });
    appendFileSync(logFilePath(workflow, today(), tmp), JSON.stringify({
      workflow, itemId: "alice@example.com", runId, level: "step",
      message: `Phase: ${step}`, ts,
    }) + "\n");
  }

  function stepChanges(): SessionEvent[] {
    return readSessionEvents(tmp).filter((e) => e.type === "step_change");
  }

  it("emits even when a matching step log was just appended (the Stepper.announce order)", async () => {
    appendStepLog("onboarding", "alice@example.com#1", "extraction", new Date().toISOString());
    await withLogContext("onboarding", "alice@example.com", async () => {
      setLogRunId("alice@example.com#1");
      emitStepChange("Onboarding 1", "extraction", tmp, "onboarding");
    });
    const events = stepChanges();
    assert.equal(events.length, 1);
    assert.equal(events[0]?.currentStep, "extraction");
  });

  it("emits when no log context is set", () => {
    emitStepChange("Onboarding 1", "extraction", tmp, "onboarding");
    assert.equal(stepChanges().length, 1);
  });

  it("emits one event per step transition (no cross-step suppression)", async () => {
    await withLogContext("onboarding", "alice@example.com", async () => {
      setLogRunId("alice@example.com#1");
      appendStepLog("onboarding", "alice@example.com#1", "extraction", new Date().toISOString());
      emitStepChange("Onboarding 1", "extraction", tmp, "onboarding");
      appendStepLog("onboarding", "alice@example.com#1", "fill-award", new Date().toISOString());
      emitStepChange("Onboarding 1", "fill-award", tmp, "onboarding");
    });
    assert.deepEqual(stepChanges().map((e) => e.currentStep), ["extraction", "fill-award"]);
  });
});

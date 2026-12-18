import { describe, it, beforeEach, afterEach } from "vitest";
import assert from "node:assert/strict";
import { existsSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  log,
  enterDaemonLogContext,
} from "@hr-automation/tracker/log";
import {
  readSessionEvents,
  __resetSessionEventsCacheForTests,
} from "@hr-automation/tracker/session-events";
import { __resetParseCacheForTests } from "@hr-automation/tracker/jsonl";

describe("enterDaemonLogContext", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "daemon-enter-ctx-"));
    __resetSessionEventsCacheForTests();
    __resetParseCacheForTests();
  });

  afterEach(() => {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  });

  it("routes log lines to the session log as daemon_log events", async () => {
    const capturedDir = dir;
    await (async () => {
      enterDaemonLogContext("onboarding", "Onboarding 1", capturedDir);
      log.warn("daemon note");
    })();

    __resetSessionEventsCacheForTests();
    const events = readSessionEvents(capturedDir);
    const daemonLogs = events.filter((e) => e.type === "daemon_log");

    assert.equal(daemonLogs.length, 1, "exactly one daemon_log event expected");
    const ev = daemonLogs[0];
    assert.equal(ev.workflowInstance, "Onboarding 1");
    assert.equal(ev.data?.level, "warn");
    assert.equal(ev.data?.message, "daemon note");
  });
});

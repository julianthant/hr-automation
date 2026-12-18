import { createDashboardContext } from "@hr-automation/server/listener";

import { afterEach, beforeEach, test, describe } from "vitest";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { rowFilePath, logFilePath, rowsDir, logsDir } from "@hr-automation/tracker/paths";

import { createDashboardHonoApp } from "../../../apps/server/src/http/app.js";
import { closeStateDbForTests, openStateDb } from "@hr-automation/tracker/state/db";
import type { TrackerEntry } from "@hr-automation/tracker/jsonl";

const TEST_DATE = "2026-05-06";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "delegated-runid-"));
});

afterEach(() => {
  closeStateDbForTests(dir);
  if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
});

function app() {
  return createDashboardHonoApp(createDashboardContext({
    dir,
    stateDb: openStateDb(dir),
    workflow: "oath-upload",
    projectionReady: false,
  }));
}

function appendTrackerEntry(workflow: string, entry: Partial<TrackerEntry>): void {
  const full: TrackerEntry = {
    workflow,
    timestamp: `${TEST_DATE}T10:00:00.000Z`,
    id: "unknown",
    runId: "unknown#1",
    status: "running",
    data: {},
    ...entry,
  };
  mkdirSync(rowsDir(dir), { recursive: true });
  appendFileSync(rowFilePath(workflow, TEST_DATE, dir), `${JSON.stringify(full)}\n`);
}

function appendLog(
  workflow: string,
  entry: Record<string, unknown>,
): void {
  mkdirSync(logsDir(dir), { recursive: true });
  appendFileSync(
    logFilePath(workflow, TEST_DATE, dir),
    `${JSON.stringify(entry)}\n`,
  );
}

function logsHubPath(workflow: string, id: string, runId: string, date: string): string {
  const subs = encodeURIComponent(
    JSON.stringify([{ id: "s1", topic: "logs", params: { workflow, id, runId, date } }]),
  );
  return `/events/hub?subs=${subs}`;
}

async function readFirstSseMessage(response: Response, timeoutMs = 750): Promise<unknown[]> {
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel();
  }, timeoutMs);

  try {
    while (!timedOut) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      const splitAt = buffered.indexOf("\n\n");
      if (splitAt >= 0) {
        const block = buffered.slice(0, splitAt);
        const dataLine = block.split("\n").find((line) => line.startsWith("data: "));
        if (dataLine) {
          clearTimeout(timer);
          await reader.cancel();
          const envelope = JSON.parse(dataLine.slice("data: ".length)) as { sub: string; data: unknown };
          return envelope.data as unknown[];
        }
      }
    }
  } finally {
    clearTimeout(timer);
    try { await reader.cancel(); } catch (ignored) { void ignored; }
  }
  return [];
}

describe("/events/logs delegated-runId routing", () => {
  test("returns child active-check logs when queried by child workflow + runId", async () => {
    const parentRunId = "oath-upload-main#1";
    const childId = "99999999";
    const childRunId = "active-check-child#1";

    appendLog("oath-upload", {
      workflow: "oath-upload",
      itemId: "prep-a3f1",
      runId: parentRunId,
      level: "step",
      message: "parent: uploading PDF",
      ts: `${TEST_DATE}T10:00:01.000Z`,
    });

    appendLog("active-check", {
      workflow: "active-check",
      itemId: childId,
      runId: childRunId,
      level: "step",
      message: "child: checking employee active status",
      ts: `${TEST_DATE}T10:00:02.000Z`,
    });
    appendLog("active-check", {
      workflow: "active-check",
      itemId: childId,
      runId: childRunId,
      level: "success",
      message: "child: employee is active",
      ts: `${TEST_DATE}T10:00:03.000Z`,
    });

    appendLog("active-check", {
      workflow: "active-check",
      itemId: "88888888",
      runId: "active-check-sibling#1",
      level: "step",
      message: "sibling: checking employee",
      ts: `${TEST_DATE}T10:00:02.500Z`,
    });

    const response = await app().request(logsHubPath("active-check", childId, childRunId, TEST_DATE));
    const messages = await readFirstSseMessage(response);

    assert.equal(messages.length, 2, `expected 2 child log entries, got ${messages.length}`);

    const texts = (messages as Array<{ message: string }>).map((m) => m.message);
    assert.ok(
      texts.every((t) => t.startsWith("child:")),
      `all messages must be child entries, got: ${JSON.stringify(texts)}`,
    );
    assert.ok(
      !texts.some((t) => t.startsWith("parent:")),
      "parent log entry must not appear in child query",
    );
    assert.ok(
      !texts.some((t) => t.startsWith("sibling:")),
      "sibling active-check log must not appear when filtering by childId",
    );
  });

  test("cross-workflow: querying oath-upload workflow does NOT return active-check logs", async () => {
    const childId = "99999999";
    const childRunId = "active-check-child#1";

    appendLog("active-check", {
      workflow: "active-check",
      itemId: childId,
      runId: childRunId,
      level: "step",
      message: "child: doing active check",
      ts: `${TEST_DATE}T10:00:02.000Z`,
    });

    const response = await app().request(logsHubPath("oath-upload", childId, childRunId, TEST_DATE));
    const messages = await readFirstSseMessage(response);

    assert.equal(
      messages.length,
      0,
      "querying the wrong (topbar) workflow must return empty — confirming that workflow param is the file discriminator",
    );
  });

  test("delegated runId is isolated from parent runId in the same workflow file", async () => {
    const parentItemId = "parent-item";
    const parentRunId = "parent-item#1";
    const childItemId = "child-item";
    const childRunId = "child-item#1";

    appendLog("active-check", {
      workflow: "active-check",
      itemId: parentItemId,
      runId: parentRunId,
      level: "step",
      message: "parent active-check log",
      ts: `${TEST_DATE}T10:00:01.000Z`,
    });
    appendLog("active-check", {
      workflow: "active-check",
      itemId: childItemId,
      runId: childRunId,
      level: "step",
      message: "child active-check log",
      ts: `${TEST_DATE}T10:00:02.000Z`,
    });

    const response = await app().request(logsHubPath("active-check", childItemId, childRunId, TEST_DATE));
    const messages = await readFirstSseMessage(response);

    assert.equal(messages.length, 1);
    assert.equal(
      (messages[0] as { message: string }).message,
      "child active-check log",
      "runId+itemId filter must isolate child from parent within same workflow file",
    );
  });
});

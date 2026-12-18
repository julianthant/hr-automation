import { privateValue } from "@hr-automation/platform/private-data";
import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, appendFileSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

import { openStateDb, closeStateDbForTests, stateDbPath } from "@hr-automation/tracker/state/db";
import {
  applyTrackerEntryLive,
  applySigintTerminalToProjection,
  __resetProjectionFailureStateForTests,
} from "@hr-automation/tracker/state/runtime";
import { trackEvent } from "@hr-automation/tracker/jsonl";
import { rowFilePath, logFilePath, rowsDir, logsDir } from "@hr-automation/tracker/paths";
import type { TrackerEntry, LogEntry } from "@hr-automation/tracker/jsonl";
import type { ProjectionSourceRef } from "@hr-automation/tracker/state/types";
import { openDatabase } from "@hr-automation/platform/sqlite";
import { rebuildProjectionForDate } from "@hr-automation/tracker/state/rebuild";

function tmpTracker(): string {
  return mkdtempSync(join(tmpdir(), "state-runtime-"));
}

function trackerEntry(date: string, status: TrackerEntry["status"] = "running"): TrackerEntry {
  return {
    workflow: "onboarding",
    timestamp: `${date}T20:00:00.000Z`,
    id: privateValue("ucsd:d584e8c08670091b"),
    runId: "run-1",
    status,
    data: { employeeName: privateValue("name:01332c876518a793") },
  };
}

function trackerSource(dir: string, date: string): ProjectionSourceRef {
  return {
    sourceKind: "tracker",
    workflow: "onboarding",
    trackerDate: date,
    path: rowFilePath("onboarding", date, dir),
    offset: 0,
  };
}

function poisonedSource(): ProjectionSourceRef {
  return {
    sourceKind: "tracker",
    workflow: "onboarding",
    trackerDate: "2026-05-21",
    path: { broken: true } as unknown as string,
    offset: 0,
  };
}

test("applyTrackerEntryLive triggers a deferred rebuild after consecutive failures", async () => {
  const dir = tmpTracker();
  __resetProjectionFailureStateForTests();
  try {
    openStateDb(dir);
    const date = "2026-05-21";

    mkdirSync(rowsDir(dir), { recursive: true });
    const jsonlPath = rowFilePath("onboarding", date, dir);
    appendFileSync(jsonlPath, `${JSON.stringify(trackerEntry(date))}\n`);

    const before = openStateDb(dir)
      .prepare("SELECT COUNT(*) AS n FROM runs WHERE item_id = '" + privateValue("ucsd:d584e8c08670091b") + "'")
      .get() as { n: number };
    assert.equal(before.n, 0, "projection should not have the row before rebuild");

    for (let i = 0; i < 3; i++) {
      assert.doesNotThrow(() => applyTrackerEntryLive(trackerEntry(date), poisonedSource(), dir));
    }

    await delay(50);

    const verifyDb = openDatabase(stateDbPath(dir));
    try {
      const row = verifyDb
        .prepare("SELECT latest_status FROM runs WHERE item_id = '" + privateValue("ucsd:d584e8c08670091b") + "'")
        .get() as { latest_status: string } | undefined;
      assert.ok(row, "rebuild should have applied the JSONL row to the projection");
      assert.equal(row.latest_status, "running");
    } finally {
      verifyDb.close();
    }
  } finally {
    __resetProjectionFailureStateForTests();
    closeStateDbForTests(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("applyTrackerEntryLive does not rebuild below the consecutive-failure threshold", async () => {
  const dir = tmpTracker();
  __resetProjectionFailureStateForTests();
  try {
    openStateDb(dir);
    const date = "2026-05-21";
    trackEvent(trackerEntry(date), dir);
    openStateDb(dir).exec("DELETE FROM runs");

    for (let i = 0; i < 2; i++) {
      assert.doesNotThrow(() => applyTrackerEntryLive(trackerEntry(date), poisonedSource(), dir));
    }
    await delay(50);

    const verifyDb = openDatabase(stateDbPath(dir));
    try {
      const row = verifyDb.prepare("SELECT COUNT(*) AS n FROM runs").get() as { n: number };
      assert.equal(row.n, 0, "no rebuild should have run below the failure threshold");
    } finally {
      verifyDb.close();
    }
  } finally {
    __resetProjectionFailureStateForTests();
    closeStateDbForTests(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("applyTrackerEntryLive resets the failure counter on a successful apply", async () => {
  const dir = tmpTracker();
  __resetProjectionFailureStateForTests();
  try {
    openStateDb(dir);
    const date = "2026-05-21";
    assert.doesNotThrow(() => applyTrackerEntryLive(trackerEntry(date), trackerSource(dir, date), dir));
    const row = openDatabase(stateDbPath(dir))
      .prepare("SELECT latest_status FROM runs WHERE item_id = '" + privateValue("ucsd:d584e8c08670091b") + "'")
      .get() as { latest_status: string } | undefined;
    assert.equal(row?.latest_status, "running");
  } finally {
    __resetProjectionFailureStateForTests();
    closeStateDbForTests(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("applySigintTerminalToProjection writes failed status to the projection", () => {
  const dir = tmpTracker();
  __resetProjectionFailureStateForTests();
  try {
    const relativeDir = relative(process.cwd(), dir);
    openStateDb(relativeDir);
    const date = "2026-05-21";
    trackEvent(trackerEntry(date, "running"), relativeDir);

    const trackEntry: TrackerEntry = {
      workflow: "onboarding",
      timestamp: `${date}T20:05:00.000Z`,
      id: privateValue("ucsd:d584e8c08670091b"),
      runId: "run-1",
      status: "failed",
      data: { employeeName: privateValue("name:01332c876518a793") },
      error: "Process terminated (SIGINT)",
      step: "extraction",
    };
    const logEntry: LogEntry = {
      workflow: "onboarding",
      itemId: privateValue("ucsd:d584e8c08670091b"),
      runId: "run-1",
      level: "error",
      message: "Process terminated (SIGINT)",
      ts: `${date}T20:05:00.000Z`,
    };

    const trackerPath = rowFilePath("onboarding", date, relativeDir);
    const logPath = logFilePath("onboarding", date, relativeDir);
    mkdirSync(logsDir(relativeDir), { recursive: true });
    appendFileSync(trackerPath, `${JSON.stringify(trackEntry)}\n`);
    appendFileSync(logPath, `${JSON.stringify(logEntry)}\n`);
    applySigintTerminalToProjection(
      trackEntry,
      logEntry,
      {
        trackerPath,
        logPath,
        trackerDate: date,
      },
      relativeDir,
    );
    rebuildProjectionForDate(openStateDb(relativeDir), { dir: relativeDir, date });

    const verifyDb = openDatabase(stateDbPath(dir));
    try {
      const run = verifyDb
        .prepare("SELECT latest_status, latest_step, latest_error FROM runs WHERE item_id = '" + privateValue("ucsd:d584e8c08670091b") + "'")
        .get() as { latest_status: string; latest_step: string; latest_error: string };
      assert.deepEqual({ ...run }, {
        latest_status: "failed",
        latest_step: "extraction",
        latest_error: "Process terminated (SIGINT)",
      });
      const logRow = verifyDb
        .prepare("SELECT level, message FROM logs WHERE item_id = '" + privateValue("ucsd:d584e8c08670091b") + "'")
        .get() as { level: string; message: string };
      assert.deepEqual({ ...logRow }, {
        level: "error",
        message: "Process terminated (SIGINT)",
      });
      const eventCount = verifyDb.prepare(
        "SELECT COUNT(*) AS n FROM run_events WHERE run_id = 'run-1'",
      ).get() as { n: number };
      assert.equal(eventCount.n, 2, "signal row must not replay under a second path identity");
    } finally {
      verifyDb.close();
    }
  } finally {
    __resetProjectionFailureStateForTests();
    closeStateDbForTests(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("applySigintTerminalToProjection is a silent no-op when the projection is not ready", () => {
  const dir = tmpTracker();
  __resetProjectionFailureStateForTests();
  try {
    const date = "2026-05-21";
    const trackEntry: TrackerEntry = {
      workflow: "onboarding",
      timestamp: `${date}T20:05:00.000Z`,
      id: privateValue("ucsd:d584e8c08670091b"),
      runId: "run-1",
      status: "failed",
      data: {},
      error: "Process terminated (SIGINT)",
    };
    const logEntry: LogEntry = {
      workflow: "onboarding",
      itemId: privateValue("ucsd:d584e8c08670091b"),
      runId: "run-1",
      level: "error",
      message: "Process terminated (SIGINT)",
      ts: `${date}T20:05:00.000Z`,
    };
    assert.doesNotThrow(() =>
      applySigintTerminalToProjection(
        trackEntry,
        logEntry,
        {
          trackerPath: rowFilePath("onboarding", date, dir),
          logPath: logFilePath("onboarding", date, dir),
          trackerDate: date,
        },
        dir,
      ),
    );
  } finally {
    __resetProjectionFailureStateForTests();
    closeStateDbForTests(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

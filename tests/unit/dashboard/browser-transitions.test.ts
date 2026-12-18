import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { createEntriesStore } from "../../../apps/dashboard/src/components/hooks/useEntries.js";
import { browserHealthTracker } from "../../../apps/dashboard/src/components/hooks/useSessions.js";
import { groupMergedEntries } from "../../../apps/dashboard/src/components/shared/entry-display.js";
import type { BrowserHealth, TrackerEntry } from "../../../apps/dashboard/src/components/shared/types.js";
import { createDemoClock } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-clock.js";
import { screenshotClock } from "../../../apps/dashboard/src/components/log-panel/OperationScreenshotsPanel.js";
import { openDashboard, readUrlState, createNavigation } from "../../../apps/dashboard/src/lib/dashboard-navigation.js";
import { toast } from "../../../apps/dashboard/src/lib/notify.js";
import * as inbox from "../../../apps/dashboard/src/lib/notifications.js";
import { reportQueueChanges } from "../../../apps/dashboard/src/lib/queue-notifications.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const day = "2026-09-09";
const item: TrackerEntry = {
  workflow: "ocr", id: "example", runId: "first", status: "running", timestamp: day + "T10:00:00Z",
};

function start(names: string[]) {
  const location = new URL("http://localhost/?wf=unknown&id=example&debug=1&date=" + day);
  const registry = names.map(name => ({ name }));
  const warn = vi.spyOn(toast, "warning").mockReturnValue("demo");
  const history = { replaceState: (_: unknown, _title: string, url: string) => { location.href = new URL(url, location).href; } };
  vi.stubGlobal("window", { history, location });
  vi.stubGlobal("document", { title: "" });
  openDashboard(registry);
  const navigation = createNavigation(readUrlState(), registry, vi.fn());
  return { warn, location, ...navigation };
}

test("registry fallback preserves the bookmark and warns once per invalid navigation", () => {
  const { warn, location, navigate } = start(["ocr", "onboarding"]);
  assert.equal(location.search, "?wf=onboarding&id=example&date=2026-09-09&debug=1");
  assert.equal(warn.mock.calls.length, 1);
  navigate({ workflow: "ocr", selectedId: "x y" });
  assert.equal(location.searchParams.get("id"), "x y");
  navigate({ workflow: "missing", selectedId: null });
  assert.equal(location.searchParams.get("wf"), "onboarding");
  assert.equal(location.searchParams.has("id"), false);
  assert.deepEqual(warn.mock.calls.map(call => call[0]), ['Unknown workflow "unknown"', 'Unknown workflow "missing"']);
});

test("only updates from the selected workflow and date can change the running title", () => {
  const { location, receive, navigate } = start(["ocr"]);
  assert.equal(location.searchParams.get("wf"), "ocr");
  receive("ocr", day, [item], groupMergedEntries([item]));
  assert.equal(document.title, "1 running — HR Dashboard");
  navigate({ date: "2026-09-10" });
  assert.equal(receive("ocr", day, [item], groupMergedEntries([item])), false);
  assert.equal(document.title, "HR Dashboard");
});

test("first observation, retry, removal and stale deliveries do not replay queue notifications", () => {
  const notify = vi.spyOn(inbox, "notify").mockReturnValue(undefined);
  let deliver!: (value: unknown) => void;
  let offline!: () => void;
  const store = createEntriesStore("ocr", day, (_, receive, disconnect) => {
    deliver = receive;
    offline = disconnect;
    return () => {};
  }, (entries, groups, previous) => reportQueueChanges(entries, groups, previous, {
    date: day, wfLabel: "OCR", preferences: { failure: false, awaitingReview: false }, select: vi.fn(),
  }));
  const stop = store.subscribe(vi.fn());
  const push = (...entries: TrackerEntry[]) => deliver({ entries, workflows: ["ocr"] });
  const review = { ...item, step: "awaiting-approval" };
  push(review);
  push(item);
  push(review);
  push(review);
  push({ ...item, status: "done" });
  push({ ...item, status: "done" });
  offline();
  push({ ...item, status: "failed" });
  push();
  push({ ...item, status: "done" });
  push(item);
  push({ ...item, status: "failed", step: "cancelled" });
  push(item);
  push({ ...item, status: "failed" });
  stop();
  push({ ...item, status: "done" });
  assert.deepEqual(notify.mock.calls.map(([spec]) => spec.kind), [
    inbox.NOTIFY_KINDS.ocrAwaitingReview, inbox.NOTIFY_KINDS.runCompleted, inbox.NOTIFY_KINDS.runFailed,
  ]);
});

test("browser faults are silent on first history and rearm only after recovery", () => {
  const error = vi.spyOn(toast, "error").mockReturnValue("failed");
  const update = browserHealthTracker();
  const push = (health: BrowserHealth) => update({
    duoQueue: [],
    workflows: [{
      instance: "one", workflow: "ocr", active: true, pidAlive: true, itemInFlight: false,
      currentItemId: null, currentTraceId: null, currentStep: null, finalStatus: null,
      sessions: [{ sessionId: "synthetic", browsers: [{ browserId: "test", system: "fixture", authState: "idle", health }] }],
    }],
  });
  push("failed");
  update({ duoQueue: [], workflows: [] });
  push("failed");
  push("refreshing");
  push("failed");
  assert.equal(error.mock.calls.length, 0);
  push("healthy");
  push("failed");
  push("failed");
  push("unhealthy");
  push("failed");
  assert.equal(error.mock.calls.length, 1);
  push("healthy");
  push("failed");
  assert.equal(error.mock.calls.length, 2);
});

test("screenshot readers share the cadence and release the last timer", () => {
  vi.useFakeTimers();
  const clock = screenshotClock();
  const a = vi.fn();
  const first = clock.subscribe(a);
  const second = clock.subscribe(vi.fn());
  assert.equal(vi.getTimerCount(), 1);
  vi.advanceTimersByTime(3000);
  first();
  vi.advanceTimersByTime(3000);
  second();
  assert.equal(a.mock.calls.length, 1);
  assert.equal(clock.snapshot(), 2);
  assert.equal(vi.getTimerCount(), 0);
});

test("demo time advances once per second across subscriber turnover and stops on teardown", () => {
  vi.useFakeTimers();
  const ticks: number[] = [];
  const clock = createDemoClock(tick => ticks.push(tick));
  const stop = clock.subscribe(vi.fn());
  vi.advanceTimersByTime(1500);
  const other = clock.subscribe(vi.fn());
  stop();
  vi.advanceTimersByTime(1500);
  other();
  vi.advanceTimersByTime(5000);
  assert.deepEqual(ticks, [1, 2, 3]);
  assert.equal(vi.getTimerCount(), 0);
});

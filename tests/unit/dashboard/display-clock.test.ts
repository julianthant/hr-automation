import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { createDisplayClock } from "../../../apps/dashboard/src/components/hooks/useNow.js";

test("display clock shares a timer, sleeps in the tray and stops after the last reader", () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", page);
  vi.useFakeTimers();
  try {
    const clock = createDisplayClock();
    const first = vi.fn();
    const second = vi.fn();
    assert.equal(vi.getTimerCount(), 0);
    const removeFirst = clock.subscribe(first);
    const removeSecond = clock.subscribe(second);
    assert.equal(vi.getTimerCount(), 1);
    const start = clock.snapshot();
    vi.advanceTimersByTime(1000);
    assert.equal(clock.snapshot(), start + 1000);
    assert.equal(second.mock.calls.length, 1);
    removeFirst();
    assert.equal(vi.getTimerCount(), 1);
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(vi.getTimerCount(), 0);
    vi.advanceTimersByTime(5000);
    assert.equal(second.mock.calls.length, 1);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(clock.snapshot(), start + 6000);
    assert.equal(second.mock.calls.length, 2);
    removeSecond();
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(vi.getTimerCount(), 0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

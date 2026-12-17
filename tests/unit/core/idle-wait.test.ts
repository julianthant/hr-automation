import { it, expect, vi } from "vitest";
import { parkWorker } from "@hr-automation/runtime/daemon/idle-wait";

it("does not clear the next wake when an early wait's old deadline passes", () => {
  vi.useFakeTimers();
  try {
    const state: Parameters<typeof parkWorker>[0] = {wakeResolve:null,shutdownResolve:null};
    const first = vi.fn(), second = vi.fn();
    parkWorker(state, 30, first);
    vi.advanceTimersByTime(15);
    state.wakeResolve?.();
    parkWorker(state, 30, second);
    vi.advanceTimersByTime(16);
    expect(second).not.toHaveBeenCalled();
    state.wakeResolve?.();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(state.shutdownResolve).toBeNull();
  } finally { vi.useRealTimers(); }
});

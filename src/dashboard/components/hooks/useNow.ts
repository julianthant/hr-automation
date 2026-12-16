import { useSyncExternalStore } from "react";

export function createDisplayClock() {
  const listeners = new Set<() => void>();
  let now = Date.now();
  let interval: ReturnType<typeof setInterval> | undefined;

  function tick() {
    now = Date.now();
    for (const notify of listeners) notify();
  }

  function stop() {
    if (interval !== undefined) clearInterval(interval);
    interval = undefined;
  }

  function syncVisibility() {
    stop();
    if (document.hidden || !listeners.size) return;
    interval = setInterval(tick, 1000);
    tick();
  }

  function subscribe(notify: () => void) {
    listeners.add(notify);
    if (listeners.size === 1) {
      document.addEventListener("visibilitychange", syncVisibility);
      syncVisibility();
    }
    return () => {
      listeners.delete(notify);
      if (listeners.size) return;
      stop();
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }

  return { subscribe, snapshot: () => now };
}

const clock = createDisplayClock();
const idle = () => () => {};
const stopped = () => 0;

export function useNow(active = true): number {
  return useSyncExternalStore(active ? clock.subscribe : idle, active ? clock.snapshot : stopped, stopped);
}

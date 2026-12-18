import { toast } from "@/lib/notify.js";
import { useSyncExternalStore } from "react";
import type { SessionState } from "@/components/shared/types";
import { sseHub } from "@/lib/sse-hub";
import { sessionStateEqual } from "./session-state-equal";

const EMPTY_STATE: SessionState = { workflows: [], duoQueue: [] };

export function browserHealthTracker() {
  let failed = new Map<string, boolean>();
  return (state: SessionState) => {
    const next = new Map<string, boolean>();
    for (const workflow of state.workflows) {
      if (!workflow.pidAlive || workflow.crashedOnLaunch) continue;
      for (const session of workflow.sessions) {
        for (const browser of session.browsers) {
          const key = JSON.stringify([workflow.instance, browser.browserId]);
          const previous = next.get(key) ?? failed.get(key);
          const fault = browser.health === "failed";
          next.set(key, fault || (browser.health !== "healthy" && previous === true));
          if (fault && previous === false) toast.error(`${browser.system} browser failed`, {
            description: browser.lastError ?? "The browser stopped responding.",
          });
        }
      }
    }
    failed = next;
  };
}

export function createSessionsStore(hub: Pick<typeof sseHub, "subscribe">) {
  const listeners = new Set<() => void>();
  const initial = { state: EMPTY_STATE, connected: false };
  let snapshot = initial;
  let stop: (() => void) | undefined;

  function publish(state: SessionState, connected: boolean) {
    if (snapshot.state === state && snapshot.connected === connected) return;
    snapshot = { state, connected };
    for (const listener of listeners) listener();
  }

  function connect() {
    let active = true;
    let track = browserHealthTracker();
    const unsubscribe = hub.subscribe<SessionState>("sessions", {}, data => {
      if (!active) return;
      const previous = snapshot.state;
      const current = sessionStateEqual(previous, data) ? previous : data;
      if (current !== previous || !snapshot.connected) track(current);
      publish(current, true);
    }, () => {
      track = browserHealthTracker();
      if (active) publish(snapshot.state, false);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }

  function subscribe(notify: () => void) {
    listeners.add(notify);
    stop ??= connect();
    return () => {
      listeners.delete(notify);
      if (listeners.size) return;
      stop?.();
      stop = undefined;
      snapshot = initial;
    };
  }

  return { subscribe, snapshot: () => snapshot };
}

const sessions = createSessionsStore(sseHub);

export function useSessions() {
  return useSyncExternalStore(sessions.subscribe, sessions.snapshot, sessions.snapshot);
}

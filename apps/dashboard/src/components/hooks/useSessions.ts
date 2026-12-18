import { useSyncExternalStore } from "react";
import type { SessionState } from "@/components/shared/types";
import { sseHub } from "@/lib/sse-hub";
import { sessionStateEqual } from "./session-state-equal";

const EMPTY_STATE: SessionState = { workflows: [], duoQueue: [] };

/**
 * Cheap structural fingerprint compare to avoid re-rendering when the SSE
 * payload is structurally identical. The actual comparison logic lives in
 * `session-state-equal.ts` so it can be unit-tested without React.
 *
 * This replaces the previous `JSON.stringify` short-circuit (1-5ms per tick
 * on large payloads) and the briefly-broken "no dedupe" variant (Tier 3
 * Task 10B) which caused TerminalDrawer's filter() to produce fresh array
 * refs on every tick, defeating React.memo on children.
 */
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
    const unsubscribe = hub.subscribe<SessionState>("sessions", {}, data => {
      if (!active) return;
      const previous = snapshot.state;
      publish(sessionStateEqual(previous, data) ? previous : data, true);
    }, () => {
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

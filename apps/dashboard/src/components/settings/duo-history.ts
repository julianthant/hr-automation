type DuoHistory = { lastCheck?: number | null; failed: boolean };

export function createDuoHistory() {
  const listeners = new Set<() => void>();
  const initial: DuoHistory = { failed: false };
  let snapshot = initial;
  let pending: AbortController | undefined;

  function publish(next: DuoHistory) {
    if (snapshot.lastCheck === next.lastCheck && snapshot.failed === next.failed) return;
    snapshot = next;
    for (const notify of listeners) notify();
  }

  async function refresh() {
    pending?.abort();
    const request = new AbortController();
    pending = request;
    const { signal } = request;
    try {
      const response = await fetch("/api/settings", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Status unavailable");
      const body = await response.json() as { duoLastCheck?: number | null };
      if (!signal.aborted) publish({ lastCheck: body.duoLastCheck ?? null, failed: false });
    } catch {
      if (!signal.aborted) publish({ ...snapshot, failed: true });
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  function subscribe(notify: () => void) {
    listeners.add(notify);
    if (listeners.size === 1) {
      window.addEventListener("focus", refresh);
      void refresh();
    }
    return () => {
      listeners.delete(notify);
      if (listeners.size) return;
      window.removeEventListener("focus", refresh);
      pending?.abort();
      snapshot = initial;
    };
  }

  return { subscribe, snapshot: () => snapshot };
}

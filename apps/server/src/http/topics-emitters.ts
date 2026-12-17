import { getDefaultWorkflow } from "./context.js";
import { registerTopic, type TopicEmitter } from "./topics.js";

function resolveWorkflow(
  params: { workflow?: string },
  deps: Parameters<TopicEmitter<Record<string, never>>>[2],
): string {
  return params.workflow && params.workflow.length > 0
    ? params.workflow
    : getDefaultWorkflow(deps);
}

export function makeDeltaTopic<T>(
  fetcher: () => T[] | Promise<T[]>,
  send: (data: T[]) => void,
  intervalMs: number,
  keyOf?: (entry: T) => string,
  shouldRead?: () => boolean,
  log?: { warn(message: string): void },
): () => void {
  let sentCount = 0;
  let firstTick = true;
  const sentKeys = new Set<string>();

  const tick = async () => {
    let events: T[];
    try {
      if (shouldRead && !shouldRead()) return;
      events = await fetcher();
    } catch (err) {
      log?.warn(`SSE delta tick failed: ${err instanceof Error ? err.message : String(err)} — retrying next tick`);
      return;
    }
    if (keyOf) {
      const fresh: T[] = [];
      for (const e of events) {
        const k = keyOf(e);
        if (sentKeys.has(k)) continue;
        sentKeys.add(k);
        fresh.push(e);
      }
      if (firstTick) { firstTick = false; send(events); return; }
      if (fresh.length > 0) send(fresh);
      return;
    }
    if (firstTick) {
      send(events);
      sentCount = events.length;
      firstTick = false;
    } else {
      if (events.length < sentCount) {
        sentCount = 0;
      }
      if (events.length > sentCount) {
        send(events.slice(sentCount));
        sentCount = events.length;
      }
    }
  };

  void tick();
  const interval = setInterval(() => void tick(), intervalMs);
  interval.unref?.();
  return () => clearInterval(interval);
}

export function makeSnapshotTopic(
  fetcher: () => unknown,
  send: (data: unknown) => void,
  intervalMs: number,
  label: string,
  shouldRead?: () => boolean,
  log?: { warn(message: string): void },
): () => void {
  let lastSerialized: string | undefined;
  const tick = () => {
    try {
      if (shouldRead && !shouldRead()) return;
      const data = fetcher();
      const serialized = JSON.stringify(data);
      if (serialized === lastSerialized) return;
      lastSerialized = serialized;
      send(data);
    } catch (err) {
      log?.warn(`${label} SSE tick failed: ${err instanceof Error ? err.message : String(err)} — retrying next tick`);
    }
  };
  tick();
  const interval = setInterval(tick, intervalMs);
  interval.unref?.();
  return () => clearInterval(interval);
}

function logEntryKey(e: {
  itemId?: string;
  runId?: string;
  ts: string;
  level: string;
  message: string;
}): string {
  return [e.itemId ?? "", e.runId ?? "", e.ts, e.level, e.message].join("\u0000");
}

export const entriesTopic: TopicEmitter<{ workflow?: string; date?: string }> = (
  params,
  send,
  deps,
) => {
  const workflow = resolveWorkflow(params, deps);
  const date = params.date ?? "";
  const { live, log } = deps.services;
  return makeSnapshotTopic(() => live.entries(workflow, date), send, 1_000, "entries", live.entriesChanged(), log);
};

registerTopic("entries", entriesTopic);

export const sessionsTopic: TopicEmitter<Record<string, never>> = (
  _params,
  send,
  deps,
) => {
  return makeSnapshotTopic(deps.services.live.sessions, send, 1_000, "sessions", undefined, deps.services.log);
};

registerTopic("sessions", sessionsTopic);

export const logsTopic: TopicEmitter<{
  workflow?: string;
  id?: string;
  runId?: string;
  date?: string;
}> = (params, send, deps) => {
  const workflow = resolveWorkflow(params, deps);
  const itemId = params.id ?? "";
  const runId = params.runId ?? "";
  const date = params.date ?? "";
  const { live, log } = deps.services;
  const query = { workflow, date, itemId, runId, today: live.today() };
  return makeDeltaTopic(() => live.logs(query), send, 500, logEntryKey, live.runChanged(runId), log);
};

registerTopic("logs", logsTopic);

export const runEventsTopic: TopicEmitter<{
  workflow?: string;
  id?: string;
  itemId?: string;
  runId?: string;
  date?: string;
}> = (params, send, deps) => {
  const workflow = resolveWorkflow(params, deps);
  const itemId = params.id ?? params.itemId ?? "";
  const runId = params.runId ?? "";
  const date = params.date ?? "";
  const { live, log } = deps.services;
  const query = { workflow, date, itemId, runId, today: live.today() };
  return makeDeltaTopic(() => live.runEvents(query), send, 500, live.runEventKey, live.runChanged(runId), log);
};

registerTopic("runEvents", runEventsTopic);

export let activeCaptureSseSubscribers = 0;

export const captureSessionsTopic: TopicEmitter<Record<string, never>> = (
  _params,
  send,
  deps,
) => {
  const { capture } = deps.services;
  send({ sessions: capture.sessions() }, "session-list");
  const unsubscribe = capture.subscribe((event) => send(event, "session-event"));
  activeCaptureSseSubscribers += 1;
  const heartbeat = setInterval(() => send({ ts: Date.now() }, "heartbeat"), 15_000);
  heartbeat.unref?.();
  return () => {
    clearInterval(heartbeat);
    unsubscribe();
    activeCaptureSseSubscribers = Math.max(0, activeCaptureSseSubscribers - 1);
  };
};

registerTopic("captureSessions", captureSessionsTopic);

import type { DashboardHonoDeps } from "./context.js";

export type TopicSend = (data: unknown, event?: string) => void;

export type TopicStop = () => void | Promise<void>;

export type TopicEmitter<P = unknown> = (
  params: P,
  send: TopicSend,
  deps: DashboardHonoDeps,
) => TopicStop;

export interface Subscription {
  id: string;
  topic: string;
  params: unknown;
}

export interface HubEnvelope {
  sub: string;
  data: unknown;
  event?: string;
}

export const topicRegistry = new Map<string, TopicEmitter<unknown>>();

export function registerTopic<P>(name: string, emitter: TopicEmitter<P>): void {
  topicRegistry.set(name, emitter as TopicEmitter<unknown>);
}

export function parseSubsQuery(
  raw: string | undefined,
): Subscription[] | { error: string } {
  if (raw === undefined || raw === "") {
    return { error: "subs query param is required" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "subs is not valid JSON" };
  }

  if (!Array.isArray(parsed)) {
    return { error: "subs must be a JSON array" };
  }

  const subs: Subscription[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < parsed.length; i++) {
    const item: unknown = parsed[i];
    if (item === null || typeof item !== "object") {
      return { error: `subs[${i}] must be an object` };
    }

    const { id, topic, params } = item as Record<string, unknown>;

    if (typeof id !== "string" || id === "") {
      return { error: `subs[${i}].id must be a non-empty string` };
    }
    if (typeof topic !== "string" || topic === "") {
      return { error: `subs[${i}].topic must be a non-empty string` };
    }
    if (seenIds.has(id)) {
      return { error: `duplicate subscription id: ${id}` };
    }

    seenIds.add(id);
    subs.push({ id, topic, params: params ?? {} });
  }

  return subs;
}

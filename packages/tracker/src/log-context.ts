import { AsyncLocalStorage } from "async_hooks";

export interface LogContext {
  kind: "run" | "daemon";
  workflow: string;
  dir?: string;
  itemId?: string;
  runId?: string;
  instance?: string;
}

const logStore = new AsyncLocalStorage<LogContext>();

export function getLogContext(): LogContext | undefined {
  return logStore.getStore();
}

export function setLogRunId(runId: string): void {
  const ctx = logStore.getStore();
  if (ctx) ctx.runId = runId;
}

export function getLogRunId(): string | undefined {
  return logStore.getStore()?.runId;
}

export function getLogWorkflow(): string | undefined {
  return logStore.getStore()?.workflow;
}

export function withLogContext<T>(
  workflow: string,
  itemId: string,
  fn: () => Promise<T>,
  dir?: string,
): Promise<T> {
  return logStore.run({ kind: "run", workflow, itemId, dir }, fn);
}

export function withDaemonLogContext<T>(
  workflow: string,
  instance: string,
  fn: () => Promise<T>,
  dir?: string,
): Promise<T> {
  return logStore.run({ kind: "daemon", workflow, instance, dir }, fn);
}

export function enterDaemonLogContext(
  workflow: string,
  instance: string,
  dir?: string,
): void {
  logStore.enterWith({ kind: "daemon", workflow, instance, dir });
}

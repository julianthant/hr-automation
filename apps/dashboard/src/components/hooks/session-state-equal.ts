import type {
  BrowserState,
  DuoQueueEntry,
  SessionInfo,
  SessionState,
  WorkflowInstanceState,
} from "@/components/shared/types";

export function sessionStateEqual(a: SessionState, b: SessionState): boolean {
  if (a === b) return true;
  return sameOrder(a.workflows, b.workflows, workflowEqual) && sameOrder(a.duoQueue, b.duoQueue, duoEntryEqual);
}

function sameOrder<T>(a: T[], b: T[], equal: (left: T, right: T) => boolean): boolean {
  if (a.length !== b.length) return false;
  for (const [i, left] of a.entries()) {
    const right = b[i];
    if (left === undefined || right === undefined || !equal(left, right)) return false;
  }
  return true;
}

export function workflowEqual(a: WorkflowInstanceState, b: WorkflowInstanceState): boolean {
  return (
    a.instance === b.instance &&
    a.active === b.active &&
    a.pidAlive === b.pidAlive &&
    a.pid === b.pid &&
    a.crashedOnLaunch === b.crashedOnLaunch &&
    a.currentItemId === b.currentItemId &&
    a.currentTraceId === b.currentTraceId &&
    a.itemInFlight === b.itemInFlight &&
    a.currentStep === b.currentStep &&
    a.finalStatus === b.finalStatus &&
    a.startedAt === b.startedAt &&
    a.daemonPhase === b.daemonPhase &&
    idleBySystemEqual(a.idleBySystem, b.idleBySystem) &&
    sessionsEqual(a.sessions, b.sessions)
  );
}

function idleBySystemEqual(
  a: WorkflowInstanceState["idleBySystem"],
  b: WorkflowInstanceState["idleBySystem"],
): boolean {
  const aKeys = a ? Object.keys(a) : [];
  const bKeys = b ? Object.keys(b) : [];
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    const left = a?.[k];
    const right = b?.[k];
    if (!left || !right || left.lastTouchAt !== right.lastTouchAt || left.refreshing !== right.refreshing) return false;
  }
  return true;
}

export function sessionsEqual(a: SessionInfo[], b: SessionInfo[]): boolean {
  return sameOrder(a, b, (left, right) =>
    left.sessionId === right.sessionId && browsersEqual(left.browsers, right.browsers));
}

function healthHistoryEqual(
  a: BrowserState["healthHistory"],
  b: BrowserState["healthHistory"],
): boolean {
  const al = a?.length ?? 0;
  const bl = b?.length ?? 0;
  if (al !== bl) return false;
  if (al === 0) return true;
  const la = a?.at(-1);
  const lb = b?.at(-1);
  if (!la || !lb) return false;
  return la.at === lb.at && la.status === lb.status;
}

export function browsersEqual(a: BrowserState[], b: BrowserState[]): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(b.map((x) => [x.browserId, x]));
  for (const x of a) {
    const y = byId.get(x.browserId);
    if (
      !y ||
      x.system !== y.system ||
      x.authState !== y.authState ||
      x.health !== y.health ||
      x.lastError !== y.lastError ||
      x.url !== y.url ||
      x.autoRecoveryPaused !== y.autoRecoveryPaused ||
      !healthHistoryEqual(x.healthHistory, y.healthHistory)
    ) {
      return false;
    }
  }
  return true;
}

export function duoEntryEqual(a: DuoQueueEntry, b: DuoQueueEntry): boolean {
  return a.requestId === b.requestId && a.state === b.state && a.position === b.position;
}

import { createOperatorDiscardError } from "@hr-automation/domain/discard-error";

const abortedKeys = new Set<string>();

function key(sessionId: string, runId: string): string {
  return `${sessionId}\0${runId}`;
}

export function requestOcrPrepareAbort(sessionId: string, runId: string): void {
  abortedKeys.add(key(sessionId, runId));
}

export function clearOcrPrepareAbort(sessionId: string, runId: string): void {
  abortedKeys.delete(key(sessionId, runId));
}

export function isOcrPrepareAbortRequested(sessionId: string, runId: string): boolean {
  return abortedKeys.has(key(sessionId, runId));
}

export { createOperatorDiscardError } from "@hr-automation/domain/discard-error";

export function isOperatorDiscardAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "OcrPrepareOperatorDiscardAbort";
}

export async function raceOcrPrepWithDiscard<T>(
  sessionId: string,
  runId: string,
  work: Promise<T>,
  pollMs = 500,
): Promise<T> {
  let tm: ReturnType<typeof setInterval> | undefined;
  const aborted = new Promise<never>((_, reject) => {
    tm = setInterval(() => {
      if (isOcrPrepareAbortRequested(sessionId, runId)) {
        reject(createOperatorDiscardError());
      }
    }, pollMs);
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    if (tm !== undefined) clearInterval(tm);
  }
}

export function _resetOcrPrepareAbortRegistryForTests(): void {
  abortedKeys.clear();
}

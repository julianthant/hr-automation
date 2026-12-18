import type { Locator } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";

export interface SafeActionOpts {
  label: string;
  timeout?: number;
  _slowThresholdMs?: number;
}

interface ActionOpts extends SafeActionOpts {
  actionName: "click" | "fill";
  fn: () => Promise<void>;
}

function isCancellation(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "CancelledError");
}

async function instrumentedAction(opts: ActionOpts): Promise<void> {
  const { label, _slowThresholdMs = 3_000, actionName, fn } = opts;
  const start = Date.now();
  try {
    await fn();
    const elapsed = Date.now() - start;
    if (elapsed > _slowThresholdMs) {
      log.warn(
        `selector fallback triggered: ${label} (${actionName} took ${elapsed}ms — likely fallback-hit or page stall)`,
      );
    } else {
      log.debug(`${label}: ${actionName}ed in ${elapsed}ms`);
    }
  } catch (err) {
    if (isCancellation(err)) throw err;
    const verb = actionName === "fill" ? "fill" : "find";
    const cause = `Can't ${verb} ${label}`;
    log.error(
      `selector fallback triggered: ${label} (${actionName} failed after ${Date.now() - start}ms — ${cause})`,
    );
    throw new Error(cause, { cause: err });
  }
}

export async function safeClick(locator: Locator, opts: SafeActionOpts): Promise<void> {
  const { timeout = 10_000 } = opts;
  return instrumentedAction({
    ...opts,
    actionName: "click",
    fn: () => locator.click({ timeout }),
  });
}

export async function clickIfPresent(
  locator: Locator,
  opts: SafeActionOpts,
): Promise<boolean> {
  let count: number;
  try {
    count = await locator.count();
  } catch (err) {
    if (isCancellation(err)) throw err;
    log.debug(`${opts.label}: count() failed, treating as absent — ${errorMessage(err)}`);
    return false;
  }
  if (count === 0) return false;
  try {
    await safeClick(locator.first(), opts);
    return true;
  } catch (err) {
    if (isCancellation(err)) throw err;
    return false;
  }
}

export async function safeFill(
  locator: Locator,
  value: string,
  opts: SafeActionOpts,
): Promise<void> {
  const { timeout = 10_000 } = opts;
  return instrumentedAction({
    ...opts,
    actionName: "fill",
    fn: () => locator.fill(value, { timeout }),
  });
}

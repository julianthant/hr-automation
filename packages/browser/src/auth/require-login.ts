import type { Page } from "playwright";
import type { SystemConfig } from "@hr-automation/runtime/kernel/types";

export function requireLogin(
  loginFn: (
    page: Page,
    instance?: string,
    abortSignal?: AbortSignal,
  ) => Promise<boolean | string>,
  failureMessage: string,
): SystemConfig["login"] {
  return async (page, instance, context) => {
    const ok = await loginFn(page, instance, context?.abortSignal);
    if (!ok) throw new Error(failureMessage);
  };
}

export function requirePrepareLogin(
  prepareFn: (page: Page) => Promise<boolean | string>,
  failureMessage: string,
): NonNullable<SystemConfig["prepareLogin"]> {
  return async (page) => {
    const prep = await prepareFn(page);
    if (prep === false) throw new Error(failureMessage);
  };
}

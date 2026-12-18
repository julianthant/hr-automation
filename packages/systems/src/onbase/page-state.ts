import type { Page } from "playwright";
import { onbaseSelectors } from "./selectors.js";

export type OnbasePageState =
  | "authenticated"
  | "viewstate-error"
  | "session-closed"
  | "forbidden"
  | "login"
  | "session-contention"
  | "unknown";

const REAUTH_STATES: ReadonlySet<OnbasePageState> = new Set([
  "session-closed",
  "login",
  "session-contention",
]);

const VIEWSTATE_ERROR_RE =
  /validation of viewstate mac failed|viewstate mac|the state information is invalid for this page/i;

const SESSION_CLOSED_RE = /it is safe to close this window/i;

const FORBIDDEN_RE = /\b403\b[\s\S]*forbidden|forbidden[\s\S]*access\s+is\s+denied/i;

const SESSION_CONTENTION_RE = /another session is currently active/i;

export function onbaseStateNeedsReauth(state: OnbasePageState): boolean {
  return REAUTH_STATES.has(state);
}

export async function isOnbaseMainMenuReady(
  page: Page,
  timeoutMs = 2_000,
): Promise<boolean> {
  return onbaseSelectors.nav
    .mainMenuButton(page)
    .isVisible({ timeout: timeoutMs })
    .catch(() => false);
}

async function readOnbasePageText(page: Page): Promise<string> {
  const [title, content] = await Promise.all([
    page.title().catch(() => ""),
    page.content().catch(() => ""),
  ]);
  return `${title}\n${content}`;
}

export async function isOnbaseViewstateError(page: Page): Promise<boolean> {
  return VIEWSTATE_ERROR_RE.test(await readOnbasePageText(page));
}

export async function isOnbaseSessionClosed(page: Page): Promise<boolean> {
  return SESSION_CLOSED_RE.test(await readOnbasePageText(page));
}

export async function isOnbaseForbidden(
  page: Page,
  responseStatus?: number,
): Promise<boolean> {
  if (responseStatus === 403) return true;
  const url = page.url();
  if (url.toLowerCase().includes("403") || url.includes("Forbidden")) return true;
  return FORBIDDEN_RE.test(await page.title().catch(() => ""));
}

export function isOnbaseLoginUrl(page: Page): boolean {
  return page.url().includes("Login.aspx");
}

export async function isOnbaseSessionContention(page: Page): Promise<boolean> {
  let frames: ReturnType<Page["frames"]>;
  try {
    frames = page.frames();
  } catch {
    return false;
  }
  for (const frame of frames) {
    const text = await frame.content().catch(() => "");
    if (SESSION_CONTENTION_RE.test(text)) return true;
  }
  return false;
}

export async function classifyOnbasePage(
  page: Page,
  responseStatus?: number,
): Promise<OnbasePageState> {
  if (await isOnbaseMainMenuReady(page)) return "authenticated";

  const url = page.url();
  if (
    responseStatus === 403 ||
    url.toLowerCase().includes("403") ||
    url.includes("Forbidden")
  ) {
    return "forbidden";
  }
  if (await isOnbaseSessionContention(page)) return "session-contention";
  if (isOnbaseLoginUrl(page)) return "login";

  const text = await readOnbasePageText(page);
  if (FORBIDDEN_RE.test(text)) return "forbidden";
  if (VIEWSTATE_ERROR_RE.test(text)) return "viewstate-error";
  if (SESSION_CLOSED_RE.test(text)) return "session-closed";
  return "unknown";
}

export class OnbasePageStateError extends Error {
  readonly state: OnbasePageState;

  constructor(state: OnbasePageState, context: string) {
    super(
      `OnBase landed on "${state}" during ${context} — not the expected app page` +
        (onbaseStateNeedsReauth(state) ? " (re-authentication required)" : ""),
    );
    this.name = "OnbasePageStateError";
    this.state = state;
  }
}

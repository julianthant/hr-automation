export type BrowserHealthKind = "ok" | "soft" | "wedged" | "expired" | "closed" | "dead";

export interface BrowserHealthVerdict {
  kind: BrowserHealthKind;
  reason?: string;
}

export const LOGIN_URL_PATTERNS: readonly string[] = [
  "a5.ucsd.edu",
  "duosecurity.com",
  "shibboleth",
  "login.microsoftonline.com",
  "/cas/login",
  "universityofcalifornia.edu/login",
  "idpz.utad",
] as const;

export function isLoginLikeUrl(url: string): boolean {
  if (!url) return false;
  const u = url.toLowerCase();
  return LOGIN_URL_PATTERNS.some((p) => u.includes(p));
}

export function isChromeErrorUrl(url: string): boolean {
  return url.toLowerCase().startsWith("chrome-error");
}

export function isBlankUrl(url: string): boolean {
  return !url || url === "about:blank";
}

export function classifyBrowserHealth(input: {
  closed: boolean;
  url: string;
  probed: boolean;
}): BrowserHealthVerdict {
  if (input.closed) return { kind: "closed", reason: "browser tab closed" };
  const { url } = input;
  if (isLoginLikeUrl(url)) return { kind: "expired", reason: "session expired — re-auth needed" };
  if (url && isChromeErrorUrl(url)) return { kind: "soft", reason: "chrome error page" };
  if (isBlankUrl(url)) return { kind: "wedged", reason: "page un-navigated (about:blank)" };
  if (!input.probed) return { kind: "wedged", reason: "page unresponsive (execution context lost)" };
  return { kind: "ok" };
}

export function isRefreshable(kind: BrowserHealthKind): boolean {
  return kind === "soft";
}

export function isReopenable(kind: BrowserHealthKind): boolean {
  return kind === "soft" || kind === "wedged" || kind === "closed";
}

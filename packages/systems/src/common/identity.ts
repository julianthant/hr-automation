import { errorMessage } from "@hr-automation/domain/errors";

export type IdentityMatchMode = "word-boundary" | "exact";

export interface IdentityMatchOptions {
  mode?: IdentityMatchMode;
  competingIdPattern?: RegExp;
}

export interface IdentityCheckResult {
  ok: boolean;
  shown: string | null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function checkDisplayedIdentity(
  expected: string,
  displayed: string | null | undefined,
  opts: IdentityMatchOptions = {},
): IdentityCheckResult {
  const expectedTrimmed = expected.trim();
  if (!expectedTrimmed) {
    throw new Error(
      "checkDisplayedIdentity: expected identity is empty — cannot verify who is displayed",
    );
  }
  const { mode = "word-boundary", competingIdPattern = /\b\d{8}\b/ } = opts;
  const text = (displayed ?? "").trim();

  const matched =
    mode === "exact"
      ? text === expectedTrimmed
      : new RegExp(`\\b${escapeRegExp(expectedTrimmed)}\\b`).test(text);
  if (matched) return { ok: true, shown: null };

  if (mode === "exact") return { ok: false, shown: text || null };
  const m = text.match(competingIdPattern);
  return { ok: false, shown: m ? (m[1] ?? m[0]) : null };
}

export interface AssertDisplayedIdentityOptions extends IdentityMatchOptions {
  expected: string;
  extract: () => Promise<string | null>;
  context: string;
  pollMs?: number;
  pollIntervalMs?: number;
  _sleep?: (ms: number) => Promise<void>;
  _now?: () => number;
}

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function assertDisplayedIdentity(
  opts: AssertDisplayedIdentityOptions,
): Promise<void> {
  const {
    expected,
    extract,
    context,
    pollMs = 0,
    pollIntervalMs = 500,
    _sleep = realSleep,
    _now = Date.now,
    ...matchOpts
  } = opts;

  const deadline = _now() + pollMs;
  for (;;) {
    let displayed: string | null;
    try {
      displayed = await extract();
    } catch (err) {
      throw new Error(
        `${context}: could not read the displayed identity to confirm it matches "${expected}" — ` +
          `refusing to proceed so no action is taken on the wrong person (cause: ${errorMessage(err)})`,
        { cause: err },
      );
    }
    const check = checkDisplayedIdentity(expected, displayed, matchOpts);
    if (check.ok) return;

    if (_now() >= deadline) {
      throw new Error(
        `${context}: displayed identity does not match the expected "${expected}"` +
          (check.shown
            ? ` — the page shows "${check.shown}" instead`
            : " — the expected identity was not found on the page") +
          ". Refusing to proceed so no action is taken on the wrong person.",
      );
    }
    await _sleep(pollIntervalMs);
  }
}

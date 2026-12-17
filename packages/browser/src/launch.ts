import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  type Browser,
  type BrowserContext,
  type Page,
  type Locator,
} from "playwright";
import { log } from "@hr-automation/tracker/log";
import { withTimeout } from "@hr-automation/platform/with-timeout";
import { stagedChromium } from "./chromium.js";

const FAILED_LAUNCH_CLEANUP_TIMEOUT_MS = 5_000;

const RETRYABLE_NAVIGATION_PATTERNS = [
  "err_network",
  "err_connection",
  "err_timed_out",
  "err_name_not_resolved",
  "err_internet_disconnected",
  "err_address_unreachable",
  "net::err",
  "chrome-error",
  "timeout",
  "timed out",
  "navigating and changing the content",
  "verification failed",
] as const;

export const DEFAULT_NAVIGATION_RETRIES = 10;
const NAVIGATION_RETRY_DELAY_MS = 6_000;

function defaultNavigationRetries(): number {
  const n = Number.parseInt(process.env.HRAUTO_NAVIGATION_RETRIES ?? "", 10);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_NAVIGATION_RETRIES;
}

export async function gotoWithRetry(
  page: Page,
  url: string,
  verify?: Locator | ((page: Page) => Promise<boolean>),
  retries = defaultNavigationRetries(),
  timeout = 15_000,
): Promise<void> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout });
      await page.waitForLoadState("networkidle", { timeout }).catch(() => {});

      if (page.url().includes("chrome-error")) {
        throw new Error("chrome-error: network failure");
      }

      if (verify) {
        const ok = typeof verify === "function"
          ? await verify(page)
          : (await verify.count()) > 0;
        if (!ok) throw new Error("Page verification failed — expected element not found");
      }

      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const retryable = RETRYABLE_NAVIGATION_PATTERNS.some((p) => msg.toLowerCase().includes(p));
      if (attempt < retries && retryable) {
        log.step(
          `Navigation failed (attempt ${attempt}/${retries}): ${msg.slice(0, 80)} — ` +
          `refreshing in ${NAVIGATION_RETRY_DELAY_MS / 1_000}s...`,
        );
        await page.waitForTimeout(NAVIGATION_RETRY_DELAY_MS);
        continue;
      }
      throw err;
    }
  }
}

export const DUO_EXTENSION_SIGNCOUNT_STRIDE = 1_000;

export function duoExtensionSignCount(nowSec: number, seq: number): number {
  return nowSec + seq * DUO_EXTENSION_SIGNCOUNT_STRIDE;
}

export function stampCredentialSignCounts(parsed: unknown, signCount: number): void {
  if (!parsed || typeof parsed !== "object") return;
  const creds = (parsed as { credentials?: unknown }).credentials;
  const list = Array.isArray(creds) ? creds : [parsed];
  for (const entry of list) {
    if (entry && typeof entry === "object") (entry as { signCount?: number }).signCount = signCount;
  }
}

function duoAutopilotSourceDir(): string | undefined {
  if (process.env.HR_AUTOMATION_DUO_EXTENSION === "0") return undefined;
  const dir = process.env.HR_AUTOMATION_DUO_EXTENSION_DIR?.trim() || join(process.cwd(), "duo-autopilot");
  if (!existsSync(join(dir, "manifest.json"))) return undefined;
  if (!existsSync(join(dir, "credentials", "duo-webauthn.json"))) return undefined;
  return dir;
}

async function reserveExtensionSeq(root: string): Promise<number> {
  const seqPath = join(root, "duo-extension-seq");
  const lockDir = join(root, "duo-extension-seq.lock");
  mkdirSync(root, { recursive: true });
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      mkdirSync(lockDir);
    } catch (err) {
      const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
      if (code !== "EEXIST") throw err;
      await sleep(30);
      continue;
    }
    try {
      let seq = 0;
      try {
        seq = Number(readFileSync(seqPath, "utf8")) || 0;
      } catch { log.debug("Duo extension sequence unavailable") }
      seq += 1;
      writeFileSync(seqPath, String(seq));
      return seq;
    } finally {
      rmSync(lockDir, { recursive: true, force: true });
    }
  }
  throw new Error("Could not reserve a Duo Autopilot signCount");
}

async function prepareDuoAutopilot(): Promise<{ extDir: string; profileDir: string } | undefined> {
  const source = duoAutopilotSourceDir();
  if (!source) return undefined;
  const root = join(process.cwd(), ".auth");
  const seq = await reserveExtensionSeq(root);
  const scratch = join(tmpdir(), `hrauto-duo-${process.pid}-${seq}`);
  const extDir = join(scratch, "ext");
  const profileDir = join(scratch, "profile");
  cpSync(source, extDir, { recursive: true });
  const credPath = join(extDir, "credentials", "duo-webauthn.json");
  const parsed = JSON.parse(readFileSync(credPath, "utf8")) as unknown;
  stampCredentialSignCounts(parsed, duoExtensionSignCount(Math.floor(Date.now() / 1000), seq));
  writeFileSync(credPath, `${JSON.stringify(parsed, null, 2)}\n`);
  mkdirSync(profileDir, { recursive: true });
  return { extDir, profileDir };
}

function forgetScratch(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export interface LaunchOptions {
  sessionDir?: string;
  viewport?: { width: number; height: number } | null;
  args?: string[];
  acceptDownloads?: boolean;
  headless?: boolean;
}

export async function launchBrowser(options: LaunchOptions = {}): Promise<{
  browser: Browser | null;
  context: BrowserContext;
  page: Page;
}> {
  const { chromium } = await import("playwright");
  const runtime = await stagedChromium(chromium, options.sessionDir);
  const viewport = options.viewport === undefined ? null : options.viewport;
  const headless = options.headless ?? false;
  const autopilot = await prepareDuoAutopilot();
  const args = [...(options.args ?? [])];
  if (autopilot) {
    args.push(`--disable-extensions-except=${autopilot.extDir}`, `--load-extension=${autopilot.extDir}`);
    process.env.HR_AUTOMATION_DUO_EXTENSION = "1";
    log.step("Duo Autopilot extension loaded");
  }

  if (options.sessionDir || autopilot) {
    const sessionDir = options.sessionDir ?? autopilot?.profileDir;
    if (!sessionDir) throw new Error("Duo Autopilot launch is missing a profile directory");
    log.step(`Launching browser (persistent session: ${sessionDir})...`);
    let context: BrowserContext | undefined;
    try {
      context = await chromium.launchPersistentContext(sessionDir, {
        ...runtime,
        ...(autopilot ? { channel: "chromium" as const } : {}),
        headless,
        viewport,
        acceptDownloads: options.acceptDownloads ?? false,
        args,
      });
      if (autopilot) {
        const scratch = join(autopilot.profileDir, "..");
        context.on("close", () => forgetScratch(scratch));
      }
      const existingPages = context.pages();
      const page = existingPages[0] ?? await context.newPage();
      return { browser: null, context, page };
    } catch (err) {
      if (autopilot) forgetScratch(join(autopilot.profileDir, ".."));
      if (context) {
        await withTimeout(
          context.close(),
          FAILED_LAUNCH_CLEANUP_TIMEOUT_MS,
          "launchBrowser persistent cleanup",
        ).catch((closeErr: unknown) => {
          log.warn(`Persistent browser cleanup failed after launch error: ${String(closeErr)}`);
        });
      }
      throw err;
    }
  }

  return launchEphemeral(chromium, { ...runtime, headless, args }, viewport, options.acceptDownloads)
}

async function launchEphemeral(
  chromium: typeof import("playwright").chromium,
  launchOptions: Parameters<typeof chromium.launch>[0],
  viewport: LaunchOptions["viewport"],
  acceptDownloads = false,
) {
  log.step("Launching browser...");
  const browser = await chromium.launch(launchOptions);
  let context: BrowserContext | undefined;
  try {
    context = await browser.newContext({
      viewport,
      acceptDownloads,
    });
    const page = await context.newPage();
    return { browser, context, page };
  } catch (err) {
    if (context) {
      await withTimeout(
        context.close(),
        FAILED_LAUNCH_CLEANUP_TIMEOUT_MS,
        "launchBrowser context cleanup",
      ).catch((closeErr: unknown) => {
        log.warn(`Browser context cleanup failed after launch error: ${String(closeErr)}`);
      });
    }
    await withTimeout(
      browser.close(),
      FAILED_LAUNCH_CLEANUP_TIMEOUT_MS,
      "launchBrowser browser cleanup",
    ).catch((closeErr: unknown) => {
      log.warn(`Browser cleanup failed after launch error: ${String(closeErr)}`);
    });
    throw err;
  }
}

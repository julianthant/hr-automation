import { randomUUID } from "node:crypto";
import { publishFile } from "@hr-automation/platform/output";
import path from "node:path";
import fs from "node:fs";
import type { Download, Page } from "playwright";
import { launchBrowser } from "@hr-automation/browser/launch";
import { fillSsoCredentials, clickSsoSubmit } from "@hr-automation/browser/auth/sso-fields";
import { armDuoBeforeSsoNavigation } from "@hr-automation/browser/auth/duo-webauthn";
import { pollDuoApproval } from "@hr-automation/browser/auth/duo-poll";
import { requestDuoApproval } from "@hr-automation/browser/auth/duo-queue";
import { validateEnv } from "@hr-automation/platform/credentials";
import { log } from "@hr-automation/tracker/log";
import {
  microsoft,
  adfs,
  kmsi,
  getExcelFrame,
  excelOnline,
  fileMenu,
} from "@hr-automation/systems/sharepoint/selectors";
import { safeClick, safeFill } from "@hr-automation/systems/common";
import JSZip from "jszip";
import { readFile as readFileAsync, writeFile as writeFileAsync } from "node:fs/promises";

export interface DownloadSharePointOptions {
  url: string;
  outDir: string;
  downloadTimeoutSeconds?: number;
  duoTimeoutSeconds?: number;
}

async function handleMicrosoftEmailStep(page: Page): Promise<void> {
  const { userId } = validateEnv();
  const emailField = microsoft.emailInput(page);
  if ((await emailField.count()) === 0) return;

  log.step("Microsoft login step — entering UCSD email...");
  await safeFill(emailField.first(), `${userId}@ucsd.edu`, {
    label: "sharepoint microsoft email input",
    timeout: 5_000,
  });
  await safeClick(microsoft.nextButton(page).first(), {
    label: "sharepoint microsoft next button",
    timeout: 5_000,
  });
  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
}

async function dismissStaySignedIn(page: Page): Promise<void> {
  const noBtn = kmsi.noButton(page);
  if ((await noBtn.count()) > 0) {
    log.step('Dismissing "Stay signed in?" prompt (No)...');
    try {
      await safeClick(noBtn.first(), {
        label: "sharepoint kmsi no button",
        timeout: 3_000,
      });
    } catch (ignored) { void ignored; }
    await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
  }
}

async function handleAdfsLogin(
  page: Page,
  opts: { abortSignal?: AbortSignal } = {},
): Promise<void> {
  const { password } = validateEnv();

  log.step("UCSD ADFS detected — filling password...");

  const usernameField = adfs.usernameInput(page).first();
  const currentUser = await usernameField.inputValue().catch(() => "");
  if (!currentUser) {
    const { userId } = validateEnv();
    await safeFill(usernameField, `${userId}@ucsd.edu`, {
      label: "sharepoint adfs username",
      timeout: 5_000,
    });
  }

  await safeFill(adfs.passwordInput(page).first(), password, {
    label: "sharepoint adfs password",
    timeout: 5_000,
  });
  await page.waitForTimeout(300);
  await armDuoBeforeSsoNavigation(page, {
    label: "ADFS submit",
    ...(opts.abortSignal ? { abortSignal: opts.abortSignal } : {}),
  });
  await safeClick(adfs.submitButton(page).first(), {
    label: "sharepoint adfs submit",
    timeout: 5_000,
  });
  log.step("ADFS submit clicked");
}

export async function loginToSharePoint(
  page: Page,
  landingUrl: string,
  opts: {
    duoTimeoutSeconds?: number;
    instance?: string;
    abortSignal?: AbortSignal;
  } = {},
): Promise<void> {
  const duoTimeoutSeconds = opts.duoTimeoutSeconds ?? 180;

  log.step("Navigating to SharePoint");
  await page.goto(landingUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {
    throw new Error("Could not open SharePoint. Check the roster link and connection.");
  });
  await page.waitForTimeout(3_000);

  await handleMicrosoftEmailStep(page);

  const isSuccessUrl = (u: string): boolean =>
    u.includes("sharepoint.com") ||
    u.includes("office.com") ||
    u.includes("login.microsoftonline.com/kmsi") ||
    u.includes("login.microsoftonline.com/login.srf");

  log.step("Waiting for SSO redirect chain to settle...");
  const settled = await page
    .waitForURL(
      (u) => {
        const s = u.toString();
        return (
          s.includes("a5.ucsd.edu") ||
          s.includes("ad-wfs-aws.ucsd.edu") ||
          s.includes("/adfs/ls") ||
          s.includes("duosecurity.com") ||
          isSuccessUrl(s)
        );
      },
      { timeout: 30_000 },
    )
    .then(() => true)
    .catch(() => false);

  const currentUrl = page.url();
  if (!settled) {
    log.warn("SSO redirect chain did not settle within 30s");
  }

  const onShibboleth = currentUrl.includes("a5.ucsd.edu");
  const onAdfs =
    currentUrl.includes("ad-wfs-aws.ucsd.edu") ||
    currentUrl.includes("/adfs/ls");

  if (onShibboleth) {
    log.step("UCSD Shibboleth SSO detected — filling credentials...");
    await fillSsoCredentials(page);
    await clickSsoSubmit(page, { abortSignal: opts.abortSignal });
  } else if (onAdfs) {
    await handleAdfsLogin(page, { ...(opts.abortSignal ? { abortSignal: opts.abortSignal } : {}) });
  }

  if (!isSuccessUrl(page.url())) {
    const duoOptions = {
      systemLabel: "SharePoint",
      successUrlMatch: isSuccessUrl,
      timeoutSeconds: duoTimeoutSeconds,
      abortSignal: opts.abortSignal,
    };
    const approved = opts.instance
      ? await requestDuoApproval(page, {
          ...duoOptions,
          system: "SharePoint",
          instance: opts.instance,
        })
      : await pollDuoApproval(page, duoOptions);

    if (!approved) {
      throw new Error("Duo approval timed out during SharePoint login");
    }
  } else {
    log.step("Already on success URL — skipping Duo poll");
  }

  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await dismissStaySignedIn(page);

  if (!isSuccessUrl(page.url())) {
    throw new Error("SharePoint authentication did not reach a success URL");
  }
}

export async function clickExcelDownloadMenu(page: Page): Promise<boolean> {
  try {
    const frame = getExcelFrame(page);

    const fileBtn = excelOnline.fileButton(frame);
    if ((await fileBtn.count()) === 0) {
      log.step("Excel File button not found — the WAC iframe may still be hydrating");
      return false;
    }

    log.step("Clicking File (Excel ribbon)...");
    await safeClick(fileBtn.first(), {
      label: "sharepoint excel file button",
      timeout: 5_000,
    });
    await page.waitForTimeout(1_000);

    const createCopy = fileMenu.createACopy(frame);
    if ((await createCopy.count()) === 0) {
      log.step("'Create a Copy' menuitem not found after File click");
      return false;
    }

    log.step("Hovering 'Create a Copy' to reveal the download flyout...");
    await createCopy.first().hover({ timeout: 3_000 });
    await page.waitForTimeout(800);

    const downloadItem = fileMenu.downloadACopy(frame);
    if ((await downloadItem.count()) === 0) {
      log.step("'Download a Copy' menuitem not visible in the Create a Copy flyout");
      return false;
    }

    log.step("Clicking 'Download a Copy'...");
    await safeClick(downloadItem.first(), {
      label: "sharepoint excel download a copy",
      timeout: 5_000,
    });
    return true;
  } catch (e) {
    log.step(
      `Auto-click path threw — falling back to manual: ${e instanceof Error ? e.message : String(e)}`,
    );
    return false;
  }
}

export async function captureExcelDownload(
  page: Page,
  outDir: string,
  opts: { downloadTimeoutSeconds?: number; filenameBase?: string; signal?: AbortSignal } = {},
): Promise<{ path: string; filename: string }> {
  const downloadTimeoutSeconds = opts.downloadTimeoutSeconds ?? 300;

  fs.mkdirSync(outDir, { recursive: true });

  const downloadPromise = new Promise<Download>((resolve) => {
    page.once("download", resolve);
  });
  const closedPromise = new Promise<"closed">((resolve) => {
    page.once("close", () => resolve("closed"));
    page.context().once("close", () => resolve("closed"));
  });

  log.step("Waiting for Excel Online viewer to settle...");
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(2_000);

  const clicked = await clickExcelDownloadMenu(page);
  if (clicked) {
    log.step("Auto-clicked Download.");
  } else {
    log.waiting(
      `Could not auto-click Download — please click File → Create a Copy → Download a Copy manually (waiting up to ${downloadTimeoutSeconds}s)...`,
    );
  }

  const result = await Promise.race([
    downloadPromise,
    closedPromise,
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), downloadTimeoutSeconds * 1000),
    ),
  ]);

  if (result === "closed") {
    throw new Error("Browser window was closed before the download completed");
  }
  if (!result) {
    throw new Error(`No download captured within ${downloadTimeoutSeconds}s`);
  }

  const suggested = result.suggestedFilename();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  let filename: string;
  if (opts.filenameBase) {
    const dotIdx = suggested.lastIndexOf(".");
    const ext = dotIdx >= 0 ? suggested.slice(dotIdx) : ".xlsx";
    filename = `${opts.filenameBase}-${stamp}${ext}`;
  } else {
    filename = `${stamp}-${suggested}`;
  }
  const outPath = await saveRoster(result, outDir, filename, opts.signal);
  log.success(`Saved: ${outPath}`);
  return { path: outPath, filename: path.basename(outPath) };
}

export async function saveRoster(download: Pick<Download, "saveAs">, outDir: string, filename: string, signal?: AbortSignal) {
  if (/[/\\:]/.test(filename) || !/\.(?:xlsx|csv)$/i.test(filename)) throw new Error("Invalid roster filename.");
  const temp = path.resolve(outDir, ".incoming-" + randomUUID());
  try {
    signal?.throwIfAborted();
    await download.saveAs(temp);
    if (filename.toLowerCase().endsWith(".xlsx")) await sanitizeDownloadedXlsx(temp);
    signal?.throwIfAborted();
    return publishFile(temp, path.resolve(outDir, filename), true);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export async function downloadSharePointFile(
  options: DownloadSharePointOptions,
): Promise<string> {
  const { url, outDir, downloadTimeoutSeconds = 300, duoTimeoutSeconds = 180 } = options;

  fs.mkdirSync(outDir, { recursive: true });

  const { browser, context, page } = await launchBrowser({ acceptDownloads: true });
  void context;

  const closeBrowser = async () => {
    if (browser) await browser.close();
    else await context.close();
  };

  try {
    await loginToSharePoint(page, url, { duoTimeoutSeconds });
    const { path: saved } = await captureExcelDownload(page, outDir, {
      downloadTimeoutSeconds,
    });
    return saved;
  } finally {
    await closeBrowser();
  }
}

const UNSUPPORTED_FILTER_ELEMENTS = ["colorFilter", "iconFilter", "extLst"] as const;

function buildElementPattern(name: string): RegExp {
  return new RegExp(`<${name}\\b[^>]*(?:/>|>[\\s\\S]*?</${name}>)`, "g");
}

export interface XlsxSanitizeResult {
  changed: boolean;
  removed: Record<string, number>;
}

export async function sanitizeDownloadedXlsx(filePath: string): Promise<XlsxSanitizeResult> {
  const original = await readFileAsync(filePath);
  const zip = await JSZip.loadAsync(original);

  const tableParts = Object.keys(zip.files).filter(
    (name) => name.startsWith("xl/tables/") && name.endsWith(".xml"),
  );
  if (tableParts.length === 0) return { changed: false, removed: {} };

  const removed: Record<string, number> = {};
  let changed = false;

  for (const part of tableParts) {
    const file = zip.file(part);
    if (!file) continue;
    const xml = await file.async("string");
    let next = xml;
    for (const element of UNSUPPORTED_FILTER_ELEMENTS) {
      const pattern = buildElementPattern(element);
      const matches = next.match(pattern);
      if (!matches || matches.length === 0) continue;
      next = next.replace(pattern, "");
      removed[element] = (removed[element] ?? 0) + matches.length;
    }
    if (next !== xml) {
      zip.file(part, next);
      changed = true;
    }
  }

  if (!changed) return { changed: false, removed: {} };

  const rebuilt = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  await writeFileAsync(filePath, rebuilt);

  const summary = Object.entries(removed)
    .map(([name, count]) => `${name}×${count}`)
    .join(", ");
  log.warn(
    `Sanitized ${filePath}: removed ${summary} from xl/tables/*.xml. These are saved filter-UI `
    + `states that ExcelJS cannot parse; no cell data was touched.`,
  );
  return { changed: true, removed };
}

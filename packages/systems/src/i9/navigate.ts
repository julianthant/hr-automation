import type { Locator, Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { classifyPlaywrightError } from "@hr-automation/domain/errors";
import { I9_APP_URL } from "@hr-automation/services/config";
import { dismissTrainingNotification } from "./login.js";

export async function closeAllKendoWindows(page: Page): Promise<void> {
  await page.evaluate(() => {
    const closers = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".k-window .k-window-action, .k-window .k-i-close, .k-window [aria-label='Close']",
      ),
    );
    closers.forEach((el) => el.click());
  }).catch(() => {});
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(250);
}

export async function resetI9Page(page: Page): Promise<void> {
  await page.goto(I9_APP_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await dismissTrainingNotification(page);
  const stale = await page.evaluate(() => document.querySelectorAll(".k-window").length).catch(() => -1);
  if (stale > 0) {
    log.warn(`[I9] ${stale} Kendo window(s) still present after reset navigation`);
  }
  log.step("[I9] page reset for this item (stale dialogs cleared)");
}

export async function snapshotKendoWindows(page: Page): Promise<string> {
  return page.evaluate(() => {
    const windows = Array.from(document.querySelectorAll<HTMLElement>(".k-window"));
    if (windows.length === 0) return "k-windows=0";
    const summaries = windows.map((w, i) => {
      const title = w.querySelector(".k-window-title")?.textContent?.trim().slice(0, 30) ?? "";
      const maybe = w as HTMLElement & { checkVisibility?: () => boolean };
      const visible = typeof maybe.checkVisibility === "function"
        ? maybe.checkVisibility()
        : w.offsetWidth > 0 && w.offsetHeight > 0 && getComputedStyle(w).visibility !== "hidden";
      return `${i + 1}:'${title}'${visible ? "" : "-hidden"}`;
    });
    return `k-windows=${windows.length} [${summaries.join(",")}]`;
  }).catch(() => "k-windows=<evaluate-failed>");
}

export async function clickWithKendoRecovery(
  page: Page,
  locator: Locator,
  label: string,
  timeout = 10_000,
): Promise<void> {
  try {
    await locator.click({ timeout });
  } catch (err) {
    const classified = classifyPlaywrightError(err);
    log.warn(
      `I9 ${label} click blocked (${classified.kind}: ${classified.summary}) — state: ${await snapshotKendoWindows(page)}`,
    );
    await closeAllKendoWindows(page);
    await locator.click({ timeout });
  }
}

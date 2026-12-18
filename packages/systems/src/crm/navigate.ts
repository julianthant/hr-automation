import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { CRM_SECTION_URLS } from "@hr-automation/services/config";
import { sectionNav } from "./selectors.js";
import { safeClick } from "../common/index.js";

const SECTION_URLS = CRM_SECTION_URLS;

export async function navigateToSection(
  page: Page,
  sectionName: string,
): Promise<void> {
  log.step(`Navigating to ${sectionName}...`);

  const sectionBaseUrl = SECTION_URLS[sectionName];
  const currentUrl = new URL(page.url());
  const recordId = currentUrl.searchParams.get("id");

  if (sectionBaseUrl && recordId) {
    await page.goto(`${sectionBaseUrl}?id=${recordId}`, {
      waitUntil: "domcontentloaded",
      timeout: 15_000,
    });
  } else {
    await safeClick(sectionNav.byName(page, sectionName).first(), {
      timeout: 10_000,
      label: `crm ${sectionName} section nav`,
    });
  }

  await page.waitForLoadState("networkidle", { timeout: 15_000 });
  log.step(`${sectionName} loaded`);
}

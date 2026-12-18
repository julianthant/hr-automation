import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { ExtractionError } from "./types.js";
import { CRM_SEARCH_URL } from "@hr-automation/services/config";
import { search as searchSelectors } from "./selectors.js";
import { clickIfPresent, safeClick } from "../common/index.js";
import { pickLatestOnboardingSearchRowIndex, type CrmSearchRowPickInput } from "./pick-latest-search-row.js";
import { errorMessage } from "@hr-automation/domain/errors";

const SEARCH_URL = CRM_SEARCH_URL;

export async function searchCrmOnboardingRecords(
  page: Page,
  query: string,
): Promise<void> {
  log.step("Searching for employee...");
  const searchUrl = `${SEARCH_URL}?q=${encodeURIComponent(query)}`;
  await page.goto(searchUrl, {
    waitUntil: "domcontentloaded",
    timeout: 15_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 15_000 });
}

export async function searchByEmail(
  page: Page,
  email: string,
): Promise<void> {
  await searchCrmOnboardingRecords(page, email);
}

export async function selectLatestResult(page: Page): Promise<void> {
  const rows = searchSelectors.resultRows(page);
  await rows.locator("a").first().waitFor({ timeout: 15_000 });

  const count = await rows.count();
  if (count === 0) {
    throw new ExtractionError("No search results found");
  }

  log.step(`Found ${count} result(s) -- selecting latest live offer...`);

  const inputs: CrmSearchRowPickInput[] = [];
  for (let i = 0; i < count; i++) {
    const cells = searchSelectors.resultRowCells(page, i);
    const cellCount = await cells.count();
    const hasNameLink = (await searchSelectors.resultRowNameLink(page, i).count()) > 0;
    const offerSentOn = cellCount > 1 ? ((await cells.nth(1).textContent())?.trim() ?? "") : "";
    const processStage = cellCount > 4 ? ((await cells.nth(4).textContent())?.trim() ?? "") : "";
    inputs.push({ hasNameLink, offerSentOn, processStage });
  }

  let latestIndex: number;
  try {
    latestIndex = pickLatestOnboardingSearchRowIndex(inputs);
  } catch (err) {
    throw new ExtractionError(errorMessage(err));
  }

  const picked = inputs[latestIndex];
  log.step(
    `Opening search row ${latestIndex} (${picked.processStage || "unknown stage"}, offer ${picked.offerSentOn || "undated"})`,
  );

  const nameLink = searchSelectors.resultRowNameLink(page, latestIndex);
  if (!(await clickIfPresent(nameLink, { label: "crm latest result name link" }))) {
    await safeClick(
      searchSelectors.resultRowCells(page, latestIndex).first(),
      { label: "crm latest result name cell" },
    );
  }

  await page.waitForLoadState("domcontentloaded", { timeout: 15_000 });
  await page.waitForLoadState("networkidle", { timeout: 15_000 });

  log.step("Selected result row");
}

import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { pickI9SignerSearchResult, searchI9Employee } from "./search.js";
import { search as searchSelectors, summary as summarySelectors } from "./selectors.js";
import type { I9SearchCriteria } from "./types.js";

export interface Section2SignerResult {
  status: "signed" | "unsigned" | "historical" | "not-found" | "unable-to-access" | "error";
  signerName: string | null;
  profileId?: string;
  i9Id?: string;
  detail?: string;
}

export function extractSignedSection2Signer(cells: readonly string[]): string | null {
  const signerName = (cells[cells.length - 1] ?? "").trim();
  return signerName || null;
}

export async function lookupSection2Signer(
  page: Page,
  criteria: I9SearchCriteria,
): Promise<Section2SignerResult> {
  const label = criteria.lastName || criteria.profileId || criteria.ssn || "?";
  log.step(`I9 Section 2 signer lookup for ${label}...`);

  let results;
  try {
    results = await searchI9Employee(page, criteria, { closeDialog: false });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    log.error(`I9 search failed for ${label}: ${detail}`);
    return { status: "error", signerName: null, detail };
  }

  if (results.length === 0) {
    const restricted = await searchSelectors
      .accessRestrictedAlert(page)
      .count()
      .catch((err) => {
        log.warn(
          `I9 ${label}: access-restricted alert check failed, treating as not-restricted — ${errorMessage(err)}`,
        );
        return 0;
      });
    if (restricted > 0) {
      log.step(`I9 ${label}: record exists but operator lacks access (restricted)`);
      return { status: "unable-to-access", signerName: null };
    }
    log.step(`No I9 record found for ${label}`);
    return { status: "not-found", signerName: null };
  }

  const hit = pickI9SignerSearchResult(results);
  if (!hit) {
    log.step(
      `I9 ${label}: no eligible signer lookup row found (only Complete Section 1/2 rows or blank actions)`,
    );
    return {
      status: "unsigned",
      signerName: null,
      detail: "No eligible I-9 row with a signed/purge/rehire action was found",
    };
  }

  const { profileId, i9Id } = hit;
  if (!profileId || !i9Id) {
    return {
      status: "error",
      signerName: null,
      detail: "I9 search result missing profileId/i9Id",
    };
  }

  try {
    const summaryUrl = new URL(
      `/form-I9/summary/${profileId}/${i9Id}`,
      page.url(),
    ).toString();
    await page.goto(summaryUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { status: "error", signerName: null, profileId, i9Id, detail };
  }

  if (page.url().includes("/form-I9-historical/")) {
    log.step(`I9 ${label}: paper/historical record — no electronic Section 2 audit row`);
    return { status: "historical", signerName: null, profileId, i9Id };
  }

  try {
    await waitForSummaryView(page);
  } catch {
    return {
      status: "error",
      signerName: null,
      profileId,
      i9Id,
      detail: "I-9 Summary heading never appeared",
    };
  }

  const auditTableConfirmedRendered = await summarySelectors
    .auditTrailHeaderRow(page)
    .first()
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);

  const row = summarySelectors.signedSection2Row(page);
  const rowCount = await row.count();
  if (rowCount === 0) {
    if (!auditTableConfirmedRendered) {
      log.warn(
        `I9 ${label}: audit-trail table never confirmed rendered before counting — refusing to report "unsigned"`,
      );
      return {
        status: "error",
        signerName: null,
        profileId,
        i9Id,
        detail: "Audit-trail table did not render in time to confirm Section 2 is genuinely unsigned",
      };
    }
    log.step(`I9 ${label}: Section 2 unsigned (no signed-section-2 audit row)`);
    return { status: "unsigned", signerName: null, profileId, i9Id };
  }

  const signerName = extractSignedSection2Signer(
    await row.getByRole("cell").allTextContents(),
  );

  if (!signerName) {
    return {
      status: "error",
      signerName: null,
      profileId,
      i9Id,
      detail: "Signer cell was empty",
    };
  }

  log.success(`I9 ${label}: Section 2 signed by ${signerName}`);
  return { status: "signed", signerName, profileId, i9Id };
}

async function waitForSummaryView(page: Page): Promise<void> {
  const summaryAnchor = summarySelectors.heading(page)
    .or(page.getByText("Electronic I-9 Audit Trail"))
    .or(page.getByText("Audit History"));
  await summaryAnchor.first().waitFor({ state: "visible", timeout: 10_000 });
}

import type { Page, FrameLocator } from "playwright";
import { ActionPlan } from "@hr-automation/systems/ucpath/action-plan";
import { assertDisplayedIdentity } from "@hr-automation/systems/common/identity";
import { oathSignature, smartHR } from "@hr-automation/systems/ucpath/selectors";
import { log } from "@hr-automation/tracker/log";
import { UCPATH_PERSON_PROFILES_URL } from "./config.js";
import type { OathSignerInput } from "@hr-automation/contracts/inputs/oath-signature";

export interface OathSignatureContext {
  employeeName: string;
  alreadyHasOath: boolean;
  oathDate: string;
  existingOathDate: string;
}

export interface OathSignaturePlanOptions {
  onProfileLoaded?: () => Promise<void>;
  onOathStaged?: () => Promise<void>;
  beforeCommit?: () => Promise<void>;
  onSaved?: () => Promise<void>;
}

export function shouldCommitOathSignature(
  input: OathSignerInput,
  ctx: Pick<OathSignatureContext, "alreadyHasOath">,
): boolean {
  return !input.dryRun && !ctx.alreadyHasOath;
}

async function waitForPageReady(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
}

async function isPersonProfilesSearchFormVisible(frame: FrameLocator): Promise<boolean> {
  return oathSignature
    .emplIdInput(frame)
    .isVisible({ timeout: 2_000 })
    .catch(() => false);
}

async function waitForPersonProfilesSearchForm(frame: FrameLocator): Promise<void> {
  await oathSignature.emplIdInput(frame).waitFor({ state: "visible", timeout: 10_000 });
}

export async function ensurePersonProfilesSearchForm(
  page: Page,
  frame: FrameLocator,
): Promise<void> {
  if (await isPersonProfilesSearchFormVisible(frame)) return;

  const returnButton = oathSignature.returnToSearchButton(frame);
  const canReturn = await returnButton.isVisible({ timeout: 2_000 }).catch(() => false);
  if (!canReturn) {
    throw new Error("Person Profiles search form is not visible and Return to Search is unavailable");
  }

  log.step("Person Profiles opened on a prior profile — returning to search...");
  await returnButton.click({ timeout: 10_000 });
  await waitForPageReady(page);
  await waitForPersonProfilesSearchForm(frame);
}

export async function navigateToPersonProfiles(page: Page): Promise<void> {
  log.step("Navigating to Person Profiles...");
  await page.goto(UCPATH_PERSON_PROFILES_URL, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await waitForPageReady(page);
  await ensurePersonProfilesSearchForm(page, oathSignature.getPersonProfileFrame(page));
  log.success("Person Profiles search form loaded");
}

async function searchByEmplId(
  page: Page,
  frame: FrameLocator,
  emplId: string,
): Promise<void> {
  log.step(`Searching for Empl ID: ${emplId}...`);
  const input = oathSignature.emplIdInput(frame);
  await input.click({ timeout: 10_000 }).catch(() => {});
  await input.fill("", { timeout: 10_000 }).catch(() => {});
  await input.fill(emplId, { timeout: 10_000 });
  await oathSignature.searchButton(frame).click({ timeout: 10_000 });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
}

async function extractEmployeeName(
  frame: FrameLocator,
  ctx: OathSignatureContext,
): Promise<void> {
  try {
    const name = await oathSignature
      .employeeNameDisplay(frame)
      .textContent({ timeout: 3_000 });
    ctx.employeeName = name?.trim() ?? "";
  } catch {
    ctx.employeeName = "";
  }
  log.success(
    `Person Profile loaded${ctx.employeeName ? `: ${ctx.employeeName}` : ""}`,
  );
}

async function probeExistingOath(
  frame: FrameLocator,
  ctx: OathSignatureContext,
): Promise<void> {
  let sentinelVisible: boolean;
  try {
    sentinelVisible = await oathSignature.noOathSentinel(frame).isVisible({ timeout: 3_000 });
  } catch (err) {
    throw new Error(
      `Existing-oath sentinel check failed — cannot determine whether an oath signature is already on file, refusing to guess (a false "already exists" would skip a required filing). Cause: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  ctx.alreadyHasOath = !sentinelVisible;
  if (ctx.alreadyHasOath) {
    ctx.existingOathDate = await readExistingOathDate(frame);
    log.warn(
      `Oath signature already exists${ctx.existingOathDate ? ` (${ctx.existingOathDate})` : ""} — handler will skip add+save.`,
    );
  }
}

async function readExistingOathDate(frame: FrameLocator): Promise<string> {
  try {
    const raw = (await oathSignature.existingOathDate(frame).textContent({ timeout: 3_000 }))?.trim() ?? "";
    return /^\d{2}\/\d{2}\/\d{4}$/.test(raw) ? raw : "";
  } catch {
    return "";
  }
}

async function clickAddNewOath(page: Page, frame: FrameLocator): Promise<void> {
  log.step("Clicking Add New Oath Signature Date...");
  await oathSignature.addNewOathLink(frame).click({ timeout: 10_000 });
  await waitForPageReady(page);
}

async function fillOathDateAndCapture(
  frame: FrameLocator,
  date: string | undefined,
  ctx: OathSignatureContext,
): Promise<void> {
  const input = oathSignature.oathDateInput(frame);
  if (date) {
    log.step(`Setting oath date to ${date}...`);
    await input.click({ timeout: 10_000 }).catch(() => {});
    await input.fill("", { timeout: 10_000 }).catch(() => {});
    await input.fill(date, { timeout: 10_000 });
  } else {
    log.step("Keeping default oath date (today) from UCPath prefill.");
  }
  try {
    const value = (await input.inputValue({ timeout: 3_000 }))?.trim() ?? "";
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(value)) {
      ctx.oathDate = value;
      log.step(`Oath date on form: ${value}`);
    }
  } catch (ignored) { void ignored; }
}

async function clickOk(page: Page, frame: FrameLocator): Promise<void> {
  log.step("Clicking OK to stage the oath row...");
  await oathSignature.oathOkButton(frame).click({ timeout: 10_000 });
  await waitForPageReady(page);
}

async function clickSave(page: Page, frame: FrameLocator, emplId: string): Promise<void> {
  log.step("Clicking Save to commit...");
  await oathSignature.saveButton(frame).click({ timeout: 10_000 });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});

  const errorCount = await smartHR.errorBanner(frame).count().catch(() => 0);
  if (errorCount > 0) {
    const errorText = await smartHR
      .errorBanner(frame)
      .nth(0)
      .textContent({ timeout: 3_000 })
      .catch(() => null);
    throw new Error(`Save failed for EID ${emplId}: ${errorText?.trim() ?? "UCPath reported an error"}`);
  }

  const confirmed = await oathSignature
    .returnToSearchButton(frame)
    .isVisible({ timeout: 5_000 })
    .catch(() => false);
  if (!confirmed) {
    throw new Error(
      `Save for EID ${emplId} did not return to the Person Profile view — UCPath's outcome is unknown, refusing to report success.`,
    );
  }
  log.success("Save clicked");
}

export async function returnToSearchForNextItem(page: Page): Promise<void> {
  await returnToSearch(page, oathSignature.getPersonProfileFrame(page));
}

export async function returnToSearch(page: Page, frame: FrameLocator): Promise<void> {
  const btn = oathSignature.returnToSearchButton(frame);
  const visible = await btn.isVisible({ timeout: 2_000 }).catch(() => false);
  if (!visible) return;
  log.step("Returning to search...");
  await btn.click({ timeout: 10_000 });
  await waitForPageReady(page);
  await waitForPersonProfilesSearchForm(frame);
}

export function buildOathSignaturePlan(
  input: OathSignerInput,
  page: Page,
  ctx: OathSignatureContext,
  options: OathSignaturePlanOptions = {},
): ActionPlan {
  const plan = new ActionPlan();
  const getFrame = (): FrameLocator => oathSignature.getPersonProfileFrame(page);

  plan.add("Navigate to Person Profiles", () => navigateToPersonProfiles(page));

  plan.add(
    `Search for Empl ID: ${input.emplId}`,
    () => searchByEmplId(page, getFrame(), input.emplId),
  );

  plan.add("Extract employee name + probe existing oath", async () => {
    await extractEmployeeName(getFrame(), ctx);
    await probeExistingOath(getFrame(), ctx);
    await assertDisplayedIdentity({
      expected: input.emplId,
      context: `Oath Signature (EID ${input.emplId})`,
      mode: "word-boundary",
      extract: async () =>
        (await oathSignature.emplIdDisplay(getFrame()).textContent({ timeout: 3_000 })) ?? "",
    });
    await options.onProfileLoaded?.();
  });

  plan.add("Click Add New Oath Signature Date (skip if already present)", async () => {
    if (ctx.alreadyHasOath) return;
    await clickAddNewOath(page, getFrame());
  });

  plan.add(
    input.date ? `Fill oath date: ${input.date}` : "Keep default oath date (today)",
    async () => {
      if (ctx.alreadyHasOath) return;
      await fillOathDateAndCapture(getFrame(), input.date, ctx);
    },
  );

  plan.add("Click OK (stage oath row)", async () => {
    if (ctx.alreadyHasOath) return;
    await clickOk(page, getFrame());
    await options.onOathStaged?.();
  });

  plan.add("Click Save (commit oath)", async () => {
    if (ctx.alreadyHasOath) return;
    if (!shouldCommitOathSignature(input, ctx)) {
      await options.beforeCommit?.();
      log.success("Dry run: skipped UCPath Save for oath signature.");
      return;
    }
    await clickSave(page, getFrame(), input.emplId);
    await options.onSaved?.();
  });

  return plan;
}

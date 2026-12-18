import type { Page } from "playwright";
import { ActionPlan } from "@hr-automation/systems/ucpath/action-plan";
import { log } from "@hr-automation/tracker/log";
import { readExistingContactNames } from "@hr-automation/systems/ucpath/personal-data";
import { emergencyContact as emergencyContactSelectors } from "@hr-automation/systems/ucpath/selectors";
import { dismissPeopleSoftModalMask } from "@hr-automation/systems/common/modal";
import { normalizePersonNameForCompare } from "@hr-automation/domain/identity/person-name";
import { mapRelationship } from "./config.js";
import { levenshteinDistance } from "@hr-automation/services/matching";
import type { EmergencyContactRecord } from "./schema.js";

export interface EmergencyContactContext {
  employeeName: string;
}

async function waitForContactPagePostback(page: Page, timeoutMs = 3_000): Promise<void> {
  const processingSelector =
    "#processing, #WAIT_win0, .ps_box-processing, [id*='PROCESSING']";
  try {
    const probe = page.locator(processingSelector).first();
    await probe.waitFor({ state: "visible", timeout: 800 });
    await probe.waitFor({ state: "hidden", timeout: timeoutMs });
  } catch (ignored) { void ignored; }
}


export interface ContactMatch {
  name: string;
  distance: number;
  isExact: boolean;
}

export function pickBestContactMatch(
  existingNames: readonly string[],
  targetName: string,
): ContactMatch | null {
  const targetNorm = normalizePersonNameForCompare(targetName, { lettersOnly: true });
  let best: ContactMatch | null = null;
  for (const candidate of existingNames) {
    const norm = normalizePersonNameForCompare(candidate, { lettersOnly: true });
    const distance = levenshteinDistance(norm, targetNorm);
    if (distance > 2) continue;
    if (!best || distance < best.distance) {
      best = { name: candidate, distance, isExact: distance === 0 };
    }
  }
  return best;
}

export async function findExistingContactDuplicate(
  page: Page,
  targetName: string,
): Promise<ContactMatch | null> {
  const existing = await readExistingContactNames(page);
  log.step(`Existing contacts on record: [${existing.join(" | ") || "none"}]`);
  return pickBestContactMatch(existing, targetName);
}

export async function ensureAllContactRowsVisible(page: Page): Promise<void> {
  const link = emergencyContactSelectors.viewAllLink(page);
  if (await link.isVisible({ timeout: 1_500 }).catch(() => false)) {
    await link.click({ timeout: 5_000 });
    await waitForContactPagePostback(page, 3_000);
  }
}

export async function prepareTargetContactRow(page: Page): Promise<number> {
  await ensureAllContactRowsVisible(page);

  const blankRow = async (): Promise<number | null> => {
    const count = await emergencyContactSelectors.contactNameInputs(page).count();
    for (let i = 0; i < count; i++) {
      const el = emergencyContactSelectors.contactNameAt(page, i);
      if ((await el.count()) === 0) continue;
      if ((await el.inputValue({ timeout: 5_000 })).trim() === "") return i;
    }
    return null;
  };

  let row = await blankRow();
  if (row !== null) {
    log.step(`Using existing blank contact row $${row} (no add-row needed)`);
    return row;
  }

  log.step("All existing contact rows are populated — adding a new row");
  await dismissPeopleSoftModalMask(page);
  await emergencyContactSelectors.addNewRowButton(page).click({ timeout: 10_000 });
  await waitForContactPagePostback(page, 3_000);
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  await ensureAllContactRowsVisible(page);

  row = await blankRow();
  if (row === null) {
    throw new Error(
      "Emergency contact: no blank contact row found after Add a new row — refusing to overwrite an existing contact.",
    );
  }
  return row;
}

export async function fillContactNameAndVerify(
  page: Page,
  name: string,
  row: number,
): Promise<void> {
  const field = emergencyContactSelectors.contactNameAt(page, row);
  await field.fill(name, { timeout: 10_000 });
  const actual = (await field.inputValue({ timeout: 5_000 })).trim();
  if (actual !== name.trim()) {
    throw new Error(
      `Emergency contact: Contact Name did not persist after fill on row $${row} — expected "${name}", field reads "${actual}". ` +
        `Refusing to continue so Save cannot fail on a blank required field.`,
    );
  }
}

export async function assertContactNameStillPresent(page: Page, name: string): Promise<void> {
  const inputs = emergencyContactSelectors.contactNameInputs(page);
  const count = await inputs.count();
  const values: string[] = [];
  for (let i = 0; i < count; i++) {
    values.push((await inputs.nth(i).inputValue({ timeout: 5_000 }).catch(() => "")).trim());
  }
  const want = normalizePersonNameForCompare(name);
  if (!values.some((v) => normalizePersonNameForCompare(v) === want)) {
    throw new Error(
      `Emergency contact: "${name}" is not present in any Contact Name field before Save — rows read [${values.join(", ")}]. ` +
        `A page postback must have discarded the fill; failing loud instead of letting Save reject.`,
    );
  }
  const blanks = values.filter((v) => v === "").length;
  if (blanks > 0) {
    throw new Error(
      `Emergency contact: ${blanks} contact row(s) have a BLANK Contact Name before Save — UCPath will refuse with ` +
        `"Highlighted fields are required. (15,30)". Rows read [${values.join(", ")}].`,
    );
  }
}

export function buildEmergencyContactPlan(
  record: EmergencyContactRecord,
  page: Page,
  _ctx: EmergencyContactContext,
): ActionPlan {
  const plan = new ActionPlan();
  const contact = record.emergencyContact;

  let targetRow = -1;
  const row = () => {
    if (targetRow < 0) throw new Error("Emergency contact: target row used before it was prepared");
    return targetRow;
  };

  plan.add("Prepare target contact row (View All + blank-row scan)", async () => {
    await dismissPeopleSoftModalMask(page);
    targetRow = await prepareTargetContactRow(page);
  });

  plan.add("Set Primary Contact", async () => {
    const cb = emergencyContactSelectors.primaryContactAt(page, row());
    if (contact.primary) {
      const checked = await cb.isChecked({ timeout: 5_000 }).catch(() => false);
      if (!checked) await cb.check({ timeout: 5_000 });
    } else {
      const checked = await cb.isChecked({ timeout: 5_000 }).catch(() => false);
      if (checked) await cb.uncheck({ timeout: 5_000 });
    }
    await waitForContactPagePostback(page, 2_000);
  });

  const relationshipLabel = mapRelationship(contact.relationship);
  plan.add(
    `Select Relationship: "${contact.relationship}" -> "${relationshipLabel}"`,
    async () => {
      await emergencyContactSelectors
        .relationshipAt(page, row())
        .selectOption({ label: relationshipLabel }, { timeout: 10_000 });
      await waitForContactPagePostback(page, 3_000);
    },
  );

  const wantsSameAddress = contact.sameAddressAsEmployee || !contact.address;
  plan.add(
    wantsSameAddress
      ? 'Check "Same Address as Employee"'
      : 'Uncheck "Same Address as Employee" and enter manual address',
    async () => {
      const sameAddrCb = emergencyContactSelectors.sameAddressAt(page, row());
      const checked = await sameAddrCb.isChecked({ timeout: 5_000 }).catch(() => false);

      if (wantsSameAddress) {
        if (!checked) await sameAddrCb.check({ timeout: 5_000 });
        await waitForContactPagePostback(page, 3_000);
        if (!contact.sameAddressAsEmployee && !contact.address) {
          log.step(
            "sameAddressAsEmployee=false + address=null — defensive fallback to same-as-employee",
          );
        }
        return;
      }

      if (checked) {
        await sameAddrCb.uncheck({ timeout: 5_000 });
        await waitForContactPagePostback(page, 3_000);
      }
      await emergencyContactSelectors
        .editAddressButtonAt(page, row())
        .waitFor({ state: "visible", timeout: 4_000 })
        .catch(() => {});

      if (!contact.address) {
        log.step("sameAddressAsEmployee=false but no address in record — leaving blank");
        return;
      }

      const addr = contact.address;
      await dismissPeopleSoftModalMask(page);
      await emergencyContactSelectors.editAddressButtonAt(page, row())
        .click({ timeout: 10_000 });
      await emergencyContactSelectors
        .address1Input(page)
        .waitFor({ state: "visible", timeout: 4_000 });

      if (addr.street) {
        await emergencyContactSelectors.address1Input(page)
          .fill(addr.street, { timeout: 10_000 });
      }
      if (addr.city) {
        await emergencyContactSelectors.cityInput(page)
          .fill(addr.city, { timeout: 10_000 });
      }
      if (addr.state) {
        await emergencyContactSelectors.stateInput(page)
          .fill(addr.state, { timeout: 10_000 });
      }
      if (addr.zip) {
        await emergencyContactSelectors.postalInput(page)
          .fill(addr.zip, { timeout: 10_000 });
      }

      await dismissPeopleSoftModalMask(page);
      await emergencyContactSelectors.editAddressOkButton(page)
        .click({ timeout: 10_000 });
      await emergencyContactSelectors
        .address1Input(page)
        .waitFor({ state: "hidden", timeout: 5_000 })
        .catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      await ensureAllContactRowsVisible(page);
    },
  );

  const primaryPhone = contact.cellPhone || contact.homePhone || contact.workPhone;
  if (primaryPhone) {
    plan.add(`Fill Phone: ${primaryPhone}`, async () => {
      await emergencyContactSelectors
        .phoneAt(page, row())
        .fill(primaryPhone, { timeout: 10_000 });
      await page.waitForTimeout(500);
    });
  } else {
    log.step("No phone number in record — skipping phone fill");
  }

  plan.add(`Fill Contact Name: ${contact.name}`, async () => {
    await fillContactNameAndVerify(page, contact.name, row());
  });

  return plan;
}

export async function readEmergencyContactPersonIdRow(page: Page): Promise<string | null> {
  const idEl = emergencyContactSelectors.personIdValue(page);
  if ((await idEl.count()) === 0) return null;
  const emplId = (await idEl.innerText({ timeout: 3_000 })).trim();
  if (!emplId) return null;

  const nameEl = emergencyContactSelectors.personNameValue(page);
  const name = (await nameEl.count()) > 0
    ? (await nameEl.innerText({ timeout: 3_000 })).trim()
    : "";

  return `Person ID ${emplId}${name ? ` ${name}` : ""} Emergency Contact`;
}

export async function extractEmployeeName(
  page: Page,
  ctx: EmergencyContactContext,
): Promise<void> {
  try {
    const rowText = await readEmergencyContactPersonIdRow(page);
    if (!rowText) return;
    const match = rowText.match(/Person ID\s+\d+\s+([A-Za-z][A-Za-z .'-]+?)\s+Emergency Contact/);
    if (match && match[1]) {
      ctx.employeeName = match[1].trim();
    }
  } catch (ignored) { void ignored; }
}

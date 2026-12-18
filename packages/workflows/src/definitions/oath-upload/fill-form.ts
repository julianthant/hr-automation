import type { Locator, Page } from "playwright";
import { basename } from "node:path";
import { safeClick, safeFill } from "@hr-automation/systems/common";
import { hrInquiry } from "@hr-automation/systems/servicenow/selectors";
import { log } from "@hr-automation/tracker/log";

export interface HrInquiryFormValues {
  subject: string;
  description: string;
  specifically: string;
  category: string;
  attachmentPath: string;
}

async function assertSelect2Choice(
  fieldLabel: string,
  choice: Locator,
  expected: string,
): Promise<void> {
  const shown = ((await choice.textContent().catch(() => null)) ?? "").trim();
  if (!shown || !shown.toLowerCase().includes(expected.trim().toLowerCase())) {
    throw new Error(
      `fillHrInquiryForm: ${fieldLabel} readback mismatch after Enter-to-accept — expected "${expected}", Select2 choice shows "${shown}"`,
    );
  }
}

export async function fillHrInquiryForm(page: Page, v: HrInquiryFormValues): Promise<void> {
  await safeFill(hrInquiry.subjectInput(page), v.subject, {
    label: "servicenow hr inquiry subject",
  });
  await safeFill(hrInquiry.descriptionInput(page), v.description, {
    label: "servicenow hr inquiry description",
  });

  await safeClick(hrInquiry.specificallyChoice(page), {
    label: "servicenow hr inquiry specifically combobox",
  });
  await safeFill(hrInquiry.select2DropSearch(page, "Specifically"), v.specifically, {
    label: "servicenow hr inquiry specifically",
  });
  await hrInquiry.select2ResultOption(page, "Specifically", v.specifically)
    .waitFor({ state: "visible", timeout: 2_000 })
    .catch(() => {});
  try {
    await safeClick(hrInquiry.select2ResultOption(page, "Specifically", v.specifically), {
      timeout: 3_000,
      label: "servicenow hr inquiry specifically option",
    });
  } catch {
    log.warn(
      `[oath-upload] Specifically dropdown didn't surface "${v.specifically}" — pressing Enter to accept the highlighted match`,
    );
    await page.keyboard.press("Enter").catch(() => {});
    await assertSelect2Choice("Specifically", hrInquiry.specificallyChoice(page), v.specifically);
  }

  const catInput = hrInquiry.categoryInput(page);
  try {
    await catInput.selectOption({ label: v.category }, { timeout: 3_000 });
  } catch {
    await safeClick(hrInquiry.categoryChoice(page), {
      label: "servicenow hr inquiry category combobox",
    });
    await safeFill(hrInquiry.select2DropSearch(page, "Category"), v.category, {
      label: "servicenow hr inquiry category",
    });
    await hrInquiry.select2ResultOption(page, "Category", v.category)
      .waitFor({ state: "visible", timeout: 2_000 })
      .catch(() => {});
    try {
      await safeClick(hrInquiry.select2ResultOption(page, "Category", v.category), {
        timeout: 3_000,
        label: "servicenow hr inquiry category option",
      });
    } catch {
      await page.keyboard.press("Enter").catch(() => {});
      await assertSelect2Choice("Category", hrInquiry.categoryChoice(page), v.category);
    }
  }

  const attachmentName = basename(v.attachmentPath);
  await hrInquiry.fileInput(page).setInputFiles(v.attachmentPath);

  try {
    await hrInquiry.attachmentConfirmationText(page, attachmentName).waitFor({
      state: "visible",
      timeout: 10_000,
    });
  } catch {
    throw new Error(
      `fillHrInquiryForm: attached "${attachmentName}" but no confirmation of the upload appeared on the form — submitting now would file the ticket with the attachment MISSING`,
    );
  }
}

export async function submitAndCaptureTicketNumber(page: Page): Promise<string> {
  const before = page.url();
  await safeClick(hrInquiry.submitButton(page), {
    label: "servicenow hr inquiry submit",
  });
  await page
    .waitForURL(
      (url) => url.toString() !== before && url.toString().includes("number="),
      { timeout: 60_000 },
    )
    .catch(() => {
    });

  const url = page.url();
  const num = parseTicketNumberFromUrl(url);
  if (!num) {
    throw new Error(
      `submitAndCaptureTicketNumber: no number= param in post-submit URL "${url}"`,
    );
  }
  return num;
}

export function parseTicketNumberFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const n = u.searchParams.get("number");
    if (n && /^HRC\d{6,}$/.test(n)) return n;
    return null;
  } catch {
    return null;
  }
}

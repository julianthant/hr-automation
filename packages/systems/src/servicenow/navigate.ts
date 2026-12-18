import type { Page } from "playwright";

export const HR_INQUIRY_FORM_URL =
  "https://support.ucsd.edu/esc?id=sc_cat_item&table=sc_cat_item&sys_id=d8af3ae8db4fe510b3187d84f39619bf";

export async function gotoHrInquiryForm(page: Page): Promise<void> {
  await page.goto(HR_INQUIRY_FORM_URL, { waitUntil: "domcontentloaded" });
}

export async function verifyOnInquiryForm(page: Page): Promise<void> {
  const title = await page.title();
  if (!title.includes("HR General Inquiry")) {
    throw new Error(
      `gotoHrInquiryForm: expected title to include "HR General Inquiry", got "${title}". URL: ${page.url()}`,
    );
  }
}

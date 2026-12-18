import type { Page, Locator } from "playwright";

export const hrInquiry = {
  subjectInput: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Subject" }),

  descriptionInput: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Description" }),

  specificallyInput: (page: Page): Locator =>
    page.getByRole("combobox", { name: "Specifically:" }),

  specificallyChoice: (page: Page): Locator =>
    page
      .getByRole("combobox", { name: "Specifically:" })
      .locator(
        'xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," select2-container ")][1]//a[contains(concat(" ",normalize-space(@class)," ")," select2-choice ")]',
      ),

  categoryInput: (page: Page): Locator =>
    page.getByRole("combobox", { name: "Category:" }),

  categoryChoice: (page: Page): Locator =>
    page
      .getByRole("combobox", { name: "Category:" })
      .locator(
        'xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," select2-container ")][1]//a[contains(concat(" ",normalize-space(@class)," ")," select2-choice ")]',
      ),

  select2DropSearch: (page: Page, fieldLabel: string): Locator =>
    page.getByRole("combobox", { name: `Select ${fieldLabel}:` }),

  select2ResultOption: (page: Page, fieldLabel: string, label: string): Locator =>
    page
      .getByRole("combobox", { name: `Select ${fieldLabel}:` })
      .locator(
        'xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," select2-drop ")][1]//*[contains(concat(" ",normalize-space(@class)," ")," select2-result-label ")]',
      )
      .filter({ hasText: label })
      .first(),

  fileInput: (page: Page): Locator =>
    page.locator('input[type="file"]').first(),

  submitButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Submit" }),

  attachmentConfirmationText: (page: Page, filename: string): Locator =>
    page.getByText(filename, { exact: false }).first(),
};

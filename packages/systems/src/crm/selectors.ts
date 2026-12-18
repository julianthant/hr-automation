import type { Page, Locator, Frame } from "playwright";

export const search = {
  resultRows: (page: Page): Locator => page.locator("table tbody tr"),

  nthResultRow: (page: Page, i: number): Locator =>
    page.locator("table tbody tr").nth(i),

  resultRowCells: (page: Page, i: number): Locator =>
    page.locator("table tbody tr").nth(i).locator("td"),

  resultRowNameLink: (page: Page, i: number): Locator =>
    page.locator("table tbody tr").nth(i).locator("td").first().locator("a"),
};

export const record = {
  thLabelFollowingTd: (page: Page, label: string): Locator =>
    page
      .locator(`th:has-text("${label}")`)
      .locator("xpath=following-sibling::td[1]"),

  tdLabelFollowingTd: (page: Page, label: string): Locator =>
    page
      .locator(`td:has-text("${label}")`)
      .locator("xpath=following-sibling::td[1]"),

  cellLabelFollowingTd: (page: Page, label: string): Locator =>
    page
      .locator(`th:has-text("${label}")`)
      .locator("xpath=following-sibling::td[1]")
      .or(
        page
          .locator(`td:has-text("${label}")`)
          .locator("xpath=following-sibling::td[1]"),
      ),

  rowLabelLastCell: (page: Page, label: string): Locator =>
    page
      .locator(`tr:has-text("${label}")`)
      .locator("td:last-child"),

  lightningFieldValue: (page: Page, label: string): Locator =>
    page
      .locator(
        `.slds-form-element:has(.slds-form-element__label:has-text("${label}")) .slds-form-element__control`,
      ),
};

export const sectionNav = {
  byName: (page: Page, sectionName: string): Locator =>
    page
      .getByRole("link", { name: new RegExp(sectionName, "i") })
      .or(page.getByText(sectionName))
      .or(page.getByRole("tab", { name: new RegExp(sectionName, "i") })),
};

export const onboardingHistory = {
  showHistoryButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Show Onboarding History" }),

  historyRows: (page: Page): Locator => page.locator("table.detailList tr"),
};

export const idocsViewer = {
  numDocs: (context: Page | Frame): Locator => context.locator("#numDocs"),

  documentNumber: (context: Page | Frame): Locator => context.locator("#documentNumber"),
};

export const crmSelectors = {
  search,
  record,
  sectionNav,
  onboardingHistory,
  idocsViewer,
};

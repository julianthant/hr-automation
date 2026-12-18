import type { Page, Frame, Locator } from "playwright";

export const ssoProbe = {
  ssoField: (page: Page): Locator =>
    page.locator('#ssousername, input[name="j_username"]'),
};

export const employeeGrid = {
  quickFindInput: (iframe: Frame): Locator => iframe.locator("#searchQuery"),

  quickFindSubmitButton: (iframe: Frame): Locator =>
    iframe.locator("#quickfindsearch_btn"),

  firstRow: (iframe: Frame): Locator => iframe.locator("#row0genieGrid"),

  allRowsByRole: (iframe: Frame): Locator => iframe.locator("div[role='row']"),

  cellByEmployeeId: (iframe: Frame, employeeId: string): Locator =>
    iframe.locator(`div[role='gridcell']:has-text('${employeeId}')`).first(),

  networkChangeError: (iframe: Frame): Locator =>
    iframe.locator("text=network change was detected"),
};

export const modalDismiss = {
  okButton: (iframe: Frame): Locator => iframe.locator("button:has-text('OK')"),

  closeButton: (iframe: Frame): Locator =>
    iframe.locator(
      "button.close-handler, button:has-text('Close'), .jqx-window-close-button",
    ),

  noMatchesText: (iframe: Frame): Locator => iframe.locator("text=No matches were found"),
};

export const dateRange = {
  calendarButton: (iframe: Frame): Locator =>
    iframe
      .locator("button:has(i.icon-k-calendar)")
      .or(iframe.locator("button[title='Select Dates']")),

  dateInputs: (iframe: Frame): Locator =>
    iframe.locator("div.timeframeSelection input.jqx-input-content"),

  applyButton: (iframe: Frame): Locator =>
    iframe
      .locator("div.timeframeSelection button[title='Apply']")
      .or(iframe.locator("div.timeframeSelection button:has-text('Apply')")),
};

export const goToMenu = {
  goToTrigger: (iframe: Frame): Locator => iframe.locator("text=Go To").first(),

  dropdownToggles: (iframe: Frame): Locator => iframe.locator(".dropdown-toggle"),

  reportsItem: (iframe: Frame): Locator =>
    iframe.locator("text=Reports").first(),

  sidebarReports: (page: Page): Locator => page.locator("div[title='Reports']"),

  timecardsItem: (iframe: Frame): Locator =>
    iframe.locator("a, li, span").filter({ hasText: /^Timecards$/ }).first(),
};

export const timecard = {
  previousPayPeriodLink: (f: Frame): Locator =>
    f.getByRole("link", { name: "Previous Pay Period" }),

  periodSelectorInput: (f: Frame): Locator => f.locator("#timeframe-selector-input"),
};

export const workspace = {
  manageDeptTab: (page: Page): Locator =>
    page.locator("span.krn-workspace-tabs__tab-title:has-text('Manage My Department')"),

  manageDeptLi: (page: Page): Locator =>
    page.locator("li[title='Manage My Department']"),
};

export const reportsPage = {
  runReportSelectors: [
    "input[value='Run Report']",
    "button:has-text('Run Report')",
    "a:has-text('Run Report')",
    "td:has-text('Run Report')",
    "input[type='submit'][value*='Run']",
    "input[type='button'][value*='Run']",
  ] as const,

  viewReportSelectors: [
    "input[value='View Report']",
    "button:has-text('View Report')",
    "text=View Report",
  ] as const,

  checkStatusSelectors: [
    "text=CHECK REPORT STATUS",
    "a:has-text('Check Report Status')",
    "td:has-text('Check Report Status')",
  ] as const,

  refreshStatusSelectors: ["text=Refresh Status"] as const,

  timecardNavTreeEntry: (listFrame: Frame): Locator =>
    listFrame.locator("a:text-is('Timecard'), span:text-is('Timecard')"),
};

export const oldKronosSelectors = {
  ssoProbe,
  employeeGrid,
  modalDismiss,
  dateRange,
  goToMenu,
  timecard,
  workspace,
  reportsPage,
};

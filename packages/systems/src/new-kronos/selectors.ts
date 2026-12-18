import type { Page, Locator, FrameLocator, Frame } from "playwright";

export function searchFrame(page: Page): FrameLocator {
  return page.frameLocator('iframe[name^="portal-frame-"]');
}

export const loadingOverlay = {
  overlay: (page: Page): Locator =>
    page.locator(".wfd-loading-overlay, [data-wfd-loading], .wfd-modal-overlay, .wfd-busy-indicator"),
};

export const navbar = {
  employeeSearchButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Employee Search" }).first(),
};

export type SearchRoot = FrameLocator | Page;

export const search = {
  searchInput: (root: SearchRoot): Locator =>
    root.getByRole("textbox", { name: "Search by Employee Name or ID" }),

  searchSubmitButton: (root: SearchRoot): Locator =>
    root.getByRole("button", { name: "Search", exact: true }),

  noResultsText: (root: SearchRoot): Locator =>
    root.getByText("There are no items to display."),

  firstResultCheckbox: (root: SearchRoot): Locator =>
    root.getByRole("checkbox", { name: "Select Item" }).first(),

  firstResultRow: (root: SearchRoot): Locator =>
    root.getByRole("menuitemradio").or(root.locator('[role="row"]')).first(),

  firstResultSlat: (root: SearchRoot): Locator =>
    root.getByRole("menuitemradio").first(),

  resultEmployeeId: (root: SearchRoot, employeeId: string): Locator =>
    root.getByText(employeeId, { exact: true }),

  closeButton: (root: SearchRoot): Locator =>
    root.getByRole("button", { name: "Employee Search Close" }),
};

export const goToMenu = {
  goToButtonOnPage: (page: Page): Locator =>
    page
      .locator("#goToDropdownButton")
      .or(page.locator(".quick-find-content").getByRole("button", { name: /go to/i }))
      .first(),

  goToButtonInFrame: (f: FrameLocator): Locator =>
    f
      .locator("#goToDropdownButton")
      .or(f.locator(".quick-find-content").getByRole("button", { name: /go to/i }))
      .first(),

  timecardItem: (page: Page): Locator => {
    const f = searchFrame(page);
    const name = /^\s*timecards?\s*$/i;
    return f
      .getByRole("option", { name })
      .or(page.getByRole("option", { name }))
      .or(f.getByRole("menuitem", { name }))
      .or(page.getByRole("menuitem", { name }));
  },

  peopleItem: (page: Page): Locator => {
    const f = searchFrame(page);
    const name = /^\s*people\s*$/i;
    return f
      .getByRole("option", { name })
      .or(page.getByRole("option", { name }))
      .or(f.getByRole("menuitem", { name }))
      .or(page.getByRole("menuitem", { name }));
  },
};

export const timecard = {
  loadedEmployeeId: (page: Page): Locator => page.locator(".emp-nav-id").first(),

  payPeriodTriggerButton: (page: Page): Locator =>
    page
      .getByRole("button", {
        name: /Pay Period|Schedule Period|^\d+\/\d+\/\d+/,
      })
      .first(),

  payPeriodLabel: (page: Page): Locator =>
    page.locator("#_timeFrame").or(page.locator(".selected-timeframe")).first(),

  previousPayPeriodOption: (page: Page): Locator =>
    page.getByRole("option", { name: "Previous Pay Period" }),

  selectRangeButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Select range" }),

  startDateInput: (page: Page): Locator => page.locator("#startDateTimeInput"),

  endDateInput: (page: Page): Locator => page.locator("#endDateTimeInput"),

  calendarMonthHeader: (page: Page): Locator =>
    page.locator("th.js-moment-picker-parent-view").first(),

  calendarPrevMonth: (page: Page): Locator =>
    page.getByRole("button", { name: "Previous month" }).first(),

  calendarNextMonth: (page: Page): Locator =>
    page.getByRole("button", { name: "Next month" }).first(),

  calendarDayCell: (page: Page, name: string | RegExp): Locator =>
    page
      .getByRole("gridcell", { name })
      .and(page.locator("td.js-moment-picker-item:not(.out-of-month)")),

  applyButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Apply" }),
};

export type PeopleRoot = Page | Frame;

export function peopleFrame(page: Page): Frame {
  if (/managePeople/i.test(page.url())) {
    return page.mainFrame();
  }
  const frame = page.frame({ url: /managePeople/i });
  if (!frame) {
    throw new Error(
      "[New Kronos] managePeople frame not found — open Go To → People before editing pay rules",
    );
  }
  return frame;
}

export function resolvePeopleRoot(page: Page): PeopleRoot | null {
  if (/managePeople/i.test(page.url())) return page;
  return page.frame({ url: /managePeople/i });
}

export const people = {
  timekeeperPanel: (root: PeopleRoot): Locator =>
    root.locator("#TimekeeperPanelPlugin"),

  timekeeperSection: (root: PeopleRoot): Locator =>
    root.locator('.panel-heading[data-target="#TimekeeperPanelPlugin"]'),

  payRuleColumnHeader: (root: PeopleRoot): Locator =>
    root.locator("#payRuleGrid .renderer-grid-header").filter({ hasText: /^Pay Rule$/ }),

  payRuleGrid: (root: PeopleRoot): Locator => root.locator("#payRuleGrid"),

  payRuleAddButton: (root: PeopleRoot): Locator =>
    root.locator("#row1payRuleGrid .iconBtn[title='Add Row']"),

  payRuleEmptyCell: (root: PeopleRoot): Locator =>
    root.locator("#row1payRuleGrid [role='gridcell']").nth(2),

  payRuleCodeCell: (root: PeopleRoot): Locator =>
    root.locator("#row1payRuleGrid [role='gridcell']").nth(2),

  payRuleDropdownList: (root: PeopleRoot): Locator =>
    root.locator("[id^='innerListBoxdropdownlisteditorpayRuleGrid']"),

  payRuleDropdownPopup: (root: PeopleRoot): Locator =>
    root.locator("[id^='listBoxdropdownlisteditorpayRuleGrid']"),

  payRuleSearchOption: (root: PeopleRoot): Locator =>
    root
      .locator("[id^='innerListBoxdropdownlisteditorpayRuleGrid']")
      .locator(".searchComponent.pe-search-button, .pe-search-button"),

  payRuleSearchInput: (root: PeopleRoot): Locator => root.getByRole("textbox"),

  payRuleSearchModal: (root: PeopleRoot): Locator =>
    root.locator(".modal-window-pe, .pe-modal-container").first(),

  payRuleSearchResultRow: (root: PeopleRoot, code: string): Locator =>
    root
      .locator(".modal-window-pe, .pe-modal-container")
      .first()
      .locator(".jqx-grid")
      .getByText(code, { exact: true })
      .first(),

  payRuleSearchOk: (root: PeopleRoot): Locator =>
    root.locator(".modal-window-pe, .pe-modal-container").first().getByRole("button", { name: /^OK$/i }),

  effectiveDateCell: (root: PeopleRoot): Locator =>
    root.locator("#row1payRuleGrid [role='gridcell']").nth(3),

  effectiveDateEditor: (root: PeopleRoot): Locator =>
    root.locator("#datetimeeditorpayRuleGrideffectiveDate"),

  effectiveDateCalendarButton: (root: PeopleRoot): Locator =>
    root.locator("#datetimeeditorpayRuleGrideffectiveDate .jqx-icon-calendar"),

  payRuleDatePicker: (root: PeopleRoot): Locator =>
    root.locator(".jqx-calendar").last(),

  payRuleDatePickerTitle: (root: PeopleRoot): Locator =>
    root.locator(".jqx-calendar-title-content").last(),

  payRuleDatePickerPrevMonth: (root: PeopleRoot): Locator =>
    root.locator(".jqx-icon-arrow-left").last(),

  payRuleDatePickerNextMonth: (root: PeopleRoot): Locator =>
    root.locator(".jqx-icon-arrow-right").last(),

  payRuleDatePickerDay: (root: PeopleRoot, day: number): Locator =>
    root
      .locator(".jqx-calendar-cell-month:not(.jqx-calendar-cell-othermonth)")
      .getByText(String(day), { exact: true })
      .first(),

  effectiveDateInput: (root: PeopleRoot): Locator =>
    root.locator("#inputdatetimeeditorpayRuleGrideffectiveDate"),

  saveButton: (root: PeopleRoot): Locator =>
    root.locator("#com\\.kronos\\.wfc\\.ngui\\.peopleeditor\\.save button[aria-label='Save']"),

  loadedEmployeeName: (root: PeopleRoot): Locator => root.locator(".empName"),
};

export const newKronosSelectors = {
  searchFrame,
  loadingOverlay,
  navbar,
  search,
  goToMenu,
  timecard,
  people,
};

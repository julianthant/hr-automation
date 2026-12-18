import type { Page, Locator } from "playwright";

export const login = {
  appLaunchLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Tracker I-9 Complete Application" }),

  idpSelect: (page: Page): Locator =>
    page.locator("#dropdownlist").or(page.getByRole("combobox")),

  idpSelectButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Select" }),

  dismissNotificationButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Dismiss the Notification" }),

  confirmYesButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Yes" }),
};

export const dashboard = {
  createNewI9Link: (page: Page): Locator =>
    page.getByRole("link", { name: "create new I9: new employee" }),

  searchOptionsButton: (page: Page): Locator =>
    page.locator("#divSearchOptions"),
};

export const profile = {
  firstName: (page: Page): Locator =>
    page.getByRole("textbox", { name: "First Name (Given Name)*" }),
  middleName: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Middle Name" }),
  lastName: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Last Name (Family Name)*" }),
  ssn: (page: Page): Locator =>
    page.getByRole("textbox", { name: "U.S. Social Security Number" }),
  dob: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Date of Birth" }),
  email: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Employee's Email Address" }),

  worksiteListbox: (page: Page): Locator =>
    page.getByRole("listbox", { name: "Worksite *" }),

  worksiteOption: (page: Page, pattern: RegExp): Locator =>
    page.getByRole("option", { name: pattern }),

  saveContinueButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Save & Continue" }),

  errorSummary: (page: Page): Locator =>
    page.getByRole("heading", { name: "Error Summary:" }),

  okButtonFirst: (page: Page): Locator =>
    page.getByRole("button", { name: "OK" }).first(),

  loaderOverlay: (page: Page): Locator =>
    page.locator(".mobile-responsive-loader"),

  duplicateDialog: (page: Page): Locator =>
    page.getByRole("dialog", { name: "Duplicate Employee Record" }),

  duplicateFirstRow: (page: Page): Locator =>
    page.getByRole("grid").last().getByRole("row").first(),

  viewEditSelectedButton: (page: Page): Locator =>
    page.getByRole("button", { name: "View/Edit Selected Record" }),
};

export const REMOTE_I9_CREATE_SUCCESS_RE =
  /^Remote Access Form I-9 (?:email\(s\)|message\(s\)) has been sent$/;

export const remoteI9 = {
  remoteSection1OnlyRadio: (page: Page): Locator =>
    page.getByRole("radio", { name: "Remote - Section 1 Only" }),

  startDateInput: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Start Date*" }),

  createI9Button: (page: Page): Locator =>
    page.getByRole("button", { name: "Create I-9" }),

  createI9OkButton: (page: Page): Locator =>
    page.getByRole("button", { name: "OK" }),

  createSuccessConfirmation: (page: Page): Locator =>
    page.getByText(REMOTE_I9_CREATE_SUCCESS_RE, { exact: true }).first(),

  createErrorMessage: (page: Page): Locator =>
    page.locator(".ErrorMessage:visible").first(),
};

const SEARCH_DIALOG_NAME = "Search for Existing Employee";

export const search = {
  dialog: (page: Page): Locator =>
    page.getByRole("dialog", { name: SEARCH_DIALOG_NAME }),

  clearFiltersLink: (page: Page): Locator =>
    page.getByRole("link", { name: "Clear Search Filters & Results" }),

  lastNameInput: (page: Page): Locator =>
    page
      .getByRole("dialog", { name: SEARCH_DIALOG_NAME })
      .getByRole("textbox", { name: "Last Name" }),

  firstNameInput: (page: Page): Locator =>
    page
      .getByRole("dialog", { name: SEARCH_DIALOG_NAME })
      .getByRole("textbox", { name: /First Name/ }),

  ssnInput: (page: Page): Locator =>
    page
      .getByRole("dialog", { name: SEARCH_DIALOG_NAME })
      .getByRole("textbox", { name: "Social Security Number" }),

  profileIdInput: (page: Page): Locator =>
    page
      .getByRole("dialog", { name: SEARCH_DIALOG_NAME })
      .getByRole("textbox", { name: "Profile ID" }),

  employeeIdInput: (page: Page): Locator =>
    page
      .getByRole("dialog", { name: SEARCH_DIALOG_NAME })
      .getByRole("textbox", { name: "Employee ID" }),

  submitButton: (page: Page): Locator =>
    page.getByRole("button", { name: "Search" }),

  accessRestrictedAlert: (page: Page): Locator =>
    page.getByText(/has not been granted access/i),

  resultRows: (page: Page): Locator =>
    page
      .getByRole("dialog", { name: SEARCH_DIALOG_NAME })
      .getByRole("grid")
      .last()
      .getByRole("row"),
};

const SIGNED_SECTION_2_RE = /Signed Section 2/;

export const summary = {
  heading: (page: Page): Locator =>
    page.getByRole("heading", { name: "I-9 Record Summary Information" }),

  auditTrailHeaderRow: (page: Page): Locator =>
    page.getByRole("row", { name: /Audit History Event/ }),

  signedSection2Row: (page: Page): Locator =>
    page.getByRole("row", { name: SIGNED_SECTION_2_RE }).first(),
};

export const i9Selectors = {
  login,
  dashboard,
  profile,
  remoteI9,
  search,
  summary,
};

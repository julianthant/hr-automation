import type { Page, Locator } from "playwright";

export const actionList = {
  menuItem: (page: Page): Locator =>
    page.getByRole("menuitem", { name: "Action List" }),

  docLink: (page: Page, docNumber: string): Locator =>
    page.getByRole("link", { name: new RegExp(`^\\s*${docNumber}\\s*$`) }),

  docLinks: (page: Page): Locator =>
    page.getByRole("link", { name: /^\s*\d+\s*$/ }),

  searchInput: (page: Page): Locator =>
    page
      .locator('.kp-input-group:has(.kp-input-button-right)')
      .getByRole("textbox", { name: "Search" }),

  searchGoButton: (page: Page): Locator =>
    page.getByRole("button", { name: "GO", exact: true }),
};

export const separationForm = {
  actionDialog: (page: Page): Locator => page.getByRole("dialog", { name: "Action", exact: true }),
  additionalComments: (page: Page): Locator => page.getByRole("textbox", { name: "Additional Separation Comments (Optional)", exact: true }),
  studentTitle: (page: Page): Locator => page.getByRole("combobox", { name: /Student Title Code/ }),
  employeeName: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Employee Last Name, First Name*" }),
  eid: (page: Page): Locator =>
    page.getByRole("textbox", { name: "EID*" }),
  lastDayWorked: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Last Day Worked*" }),
  separationDate: (page: Page): Locator =>
    page.getByRole("textbox", { name: /Separation Date/ }),
  terminationType: (page: Page): Locator =>
    page.getByRole("combobox", { name: "Type of Termination*" }),
  location: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Location *" }),
};

export const timekeeperTasks = {
  requestAcknowledgedCheckbox: (page: Page): Locator =>
    page.getByRole("checkbox", { name: "Request Acknowledged - In Progress" }),

  timekeeperName: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Timekeeper Name:*" }),

  timekeeperComments: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Timekeeper/Approver Comments:" }),
};

export const finalTransactions = {
  terminationEffDate: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Termination Effective Date*" }),

  department: (page: Page): Locator =>
    page.getByRole("combobox", { name: "Department*" }),

  payrollTitleCode: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Payroll Title Code*" }),

  payrollTitle: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Payroll Title*" }),
};

export const transactionResults = {
  submittedTemplateCheckbox: (page: Page): Locator =>
    page.getByRole("checkbox", { name: "Submitted Termination Template" }),

  transactionNumber: (page: Page): Locator =>
    page.getByRole("textbox", { name: "Transaction Number:*" }),

  doesNotNeedFinalPayRadio: (page: Page): Locator =>
    page.getByRole("radio", {
      name: "Does not need Final Pay (student employee)",
    }),
};

export const save = {
  navbarSaveButton: (page: Page): Locator =>
    page
      .locator('[class*="action-bar"] button:has-text("Save")')
      .or(page.locator('nav button:has-text("Save")'))
      .or(page.getByRole("button", { name: "Save", exact: true })),
};

export const kualiSelectors = {
  actionList,
  separationForm,
  timekeeperTasks,
  finalTransactions,
  transactionResults,
  save,
};

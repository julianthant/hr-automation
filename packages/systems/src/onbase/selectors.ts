import type { Page, FrameLocator, Locator } from "playwright";

export const nav = {
  mainMenuButton: (page: Page): Locator =>
    page.getByRole("navigation", { name: "Main Menu" }),

  importDocumentMenuItem: (page: Page): Locator =>
    page.getByRole("menuitem", { name: "Import Document" }),

  documentRetrievalMenuItem: (page: Page): Locator =>
    page.getByRole("menuitem", { name: "Document Retrieval" }),
};

export const importForm = {
  frame: (page: Page): FrameLocator =>
    page.frameLocator('iframe[name="NavPanelIFrame"]'),

  fileInput: (frame: FrameLocator): Locator =>
    frame.locator('input[type="file"]'),

  documentTypeGroupsSelect: (frame: FrameLocator): Locator =>
    frame.getByRole("combobox", { name: "Document Type Groups" }),

  documentTypesSelect: (frame: FrameLocator): Locator =>
    frame.getByRole("combobox", { name: "Document Types" }),

  fileTypeSelect: (frame: FrameLocator): Locator =>
    frame.getByRole("combobox", { name: "File Type" }),

  keysetLookupSelect: (frame: FrameLocator): Locator =>
    frame.getByRole("combobox", { name: "Keyset Lookup" }),

  keysetApplyButton: (frame: FrameLocator): Locator =>
    frame.getByRole("button", { name: "Keyset Lookup" }),

  keywordInput: (frame: FrameLocator, label: string): Locator =>
    frame.getByRole("textbox", { name: label, exact: true }),

  keywordCombobox: (frame: FrameLocator, label: string): Locator =>
    frame.getByRole("combobox", { name: label, exact: true }),

  ucpathIdInput: (frame: FrameLocator): Locator =>
    frame.getByRole("textbox", { name: "UCPath ID", exact: true }),

  documentNameInput: (frame: FrameLocator): Locator =>
    frame.getByRole("textbox", { name: "Document Name", exact: true }),

  importButton: (frame: FrameLocator): Locator =>
    frame.getByRole("button", { name: "Import", exact: true }),

  clearKeywordsButton: (frame: FrameLocator): Locator =>
    frame.getByRole("button", { name: "Clear Keywords" }),

  clearAllButton: (frame: FrameLocator): Locator =>
    frame.getByRole("button", { name: "Clear All" }),
};

export const keysetLookup = {
  dialog: (page: Page): Locator => page.getByRole("dialog", { name: "Employee Lookup" }),

  frame: (page: Page): FrameLocator =>
    page.frameLocator('iframe[src*="ReverseKeysetLookup.aspx"]'),

  ucpathIdInput: (frame: FrameLocator): Locator =>
    frame.getByRole("textbox", { name: "UCPath ID", exact: true }),

  findButton: (frame: FrameLocator): Locator =>
    frame.getByRole("button", { name: "Find", exact: true }),

  selectEmployeeButton: (page: Page): Locator =>
    page.getByRole("dialog", { name: "Employee Lookup" }).getByRole("button", {
      name: "Select Employee",
    }),

  closeButton: (page: Page): Locator =>
    page.getByRole("dialog", { name: "Employee Lookup" }).getByRole("button", {
      name: "Close Dialog",
    }),

  noMatchMessage: (page: Page): Locator =>
    page.getByText("No matching records were found"),

  noMatchOkButton: (page: Page): Locator =>
    page.getByRole("alertdialog", { name: "Message" }).getByRole("button", { name: "OK" }),
};

export const documentQueue = {
  frame: (page: Page): FrameLocator =>
    page.frameLocator('iframe[name="frmViewer"]'),

  queuedRow: (frame: FrameLocator, fileName: string): Locator =>
    frame.getByRole("row", { name: new RegExp(escapeForRegExp(fileName), "i") }),

  removeButtons: (frame: FrameLocator): Locator =>
    frame.getByRole("button", { name: "Remove" }),
};

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const onbaseSelectors = { nav, importForm, keysetLookup, documentQueue };

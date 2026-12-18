import type { Page, Locator, FrameLocator } from "playwright";

export const microsoft = {
  emailInput: (page: Page): Locator =>
    page
      .locator('input[type="email"]')
      .or(page.locator('input[name="loginfmt"]')),

  nextButton: (page: Page): Locator =>
    page
      .getByRole("button", { name: /^next$/i })
      .or(page.locator('input[type="submit"][value*="Next" i]'))
      .or(page.locator('input[type="submit"]')),
};

export const adfs = {
  usernameInput: (page: Page): Locator =>
    page
      .locator('input[name="UserName"]')
      .or(page.locator("#userNameInput"))
      .or(page.getByRole("textbox", { name: /User Account/i })),

  passwordInput: (page: Page): Locator =>
    page
      .locator('input[name="Password"]')
      .or(page.locator("#passwordInput"))
      .or(page.getByRole("textbox", { name: /^password$/i })),

  submitButton: (page: Page): Locator =>
    page
      .locator("#submitButton")
      .or(page.getByRole("button", { name: /^sign in$/i })),
};

export const kmsi = {
  noButton: (page: Page): Locator =>
    page
      .getByRole("button", { name: /^no$/i })
      .or(page.locator('input[type="button"][value="No"]'))
      .or(page.locator('input[type="submit"][value="No"]')),
};

export function getExcelFrame(page: Page): FrameLocator {
  return page.frameLocator('iframe[name="WacFrame_Excel_0"]');
}

export const excelOnline = {
  fileButton: (f: FrameLocator): Locator =>
    f.getByRole("button", { name: "File", exact: true }),
};

export const fileMenu = {
  createACopy: (f: FrameLocator): Locator =>
    f.getByRole("menuitem", { name: "Create a Copy" }),

  downloadACopy: (f: FrameLocator): Locator =>
    f.getByRole("menuitem", { name: "Download a Copy" }),
};

import type { Page } from "playwright";

export async function dismissPeopleSoftModalMask(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      document.querySelectorAll("#pt_modalMask, .ptModalMask").forEach((el) => {
        (el as HTMLElement).style.display = "none";
      });
    })
    .catch(() => {});
}

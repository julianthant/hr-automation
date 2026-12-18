import type { Page } from "playwright";
import { launchBrowser } from "@hr-automation/browser/launch";
import { loginToNewKronos } from "@hr-automation/systems/auth/login";
import {
  NEW_KRONOS_URL,
  searchEmployee,
  selectEmployeeResult,
  clickGoToPeople,
  verifyPeopleEmployee,
  resetNewKronosToHome,
} from "@hr-automation/systems/new-kronos/navigate";

const eids = process.argv.slice(2);
if (eids.length < 2) {
  console.error("Usage: verify-kronos-people-batch.ts <eid1> <eid2> [...]");
  process.exit(1);
}

async function openAndVerify(page: Page, eid: string): Promise<boolean> {
  await resetNewKronosToHome(page);
  if (!(await searchEmployee(page, eid))) {
    console.error(`  ${eid}: NOT FOUND in search`);
    return false;
  }
  if (!(await selectEmployeeResult(page))) {
    console.error(`  ${eid}: select failed`);
    return false;
  }
  if (!(await clickGoToPeople(page, eid))) {
    console.error(`  ${eid}: clickGoToPeople failed`);
    return false;
  }
  const idCheck = await verifyPeopleEmployee(page, eid);
  if (!idCheck.ok) {
    console.error(
      `  ${eid}: IDENTITY MISMATCH — editor shows ${idCheck.shownEid ?? "unknown"}, not ${eid}`,
    );
    return false;
  }
  console.log(`  ${eid}: OK — editor confirmed showing ${eid}`);
  return true;
}

async function main() {
  const { browser, page } = await launchBrowser({ headless: true });
  try {
    await page.goto(NEW_KRONOS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
    if (!(await loginToNewKronos(page))) throw new Error("auth failed");

    for (const eid of eids) {
      console.log(`\n--- EID ${eid} ---`);
      if (!(await openAndVerify(page, eid))) process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

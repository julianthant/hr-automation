import type { Page } from "playwright";

import { resolveCurrentVisibleTimecardRange, resolvePreviousVisibleTimecardRange, type TimecardDateRange, type VisibleTimecardMonthDays } from "@hr-automation/domain/timecard";
export { resolveCurrentVisibleTimecardRange, resolvePreviousVisibleTimecardRange, didPeriodLabelSwitch, formatTimecardDate, timecardCheckWindows, type TimecardDateRange, type TimecardMonthDay, type VisibleTimecardMonthDays } from "@hr-automation/domain/timecard";

export interface TimecardDriver {
  goToTimecard(page: Page): Promise<boolean>;
  afterGoTo?(page: Page): Promise<void>;
  afterSwitch?(page: Page): Promise<void>;
  switchPeriod(page: Page): Promise<boolean>;
  readVisibleMonthDays(page: Page): Promise<VisibleTimecardMonthDays>;
  readLastDate(page: Page, range: TimecardDateRange): Promise<string | null>;
}

export async function runTimecardCheck(
  page: Page,
  driver: TimecardDriver,
  now: Date = new Date(),
): Promise<string | null> {
  const ok = await driver.goToTimecard(page);
  if (!ok) return null;

  await page.waitForTimeout(3_000);
  if (driver.afterGoTo) await driver.afterGoTo(page);

  const currentRange = resolveCurrentVisibleTimecardRange(
    await driver.readVisibleMonthDays(page),
    now,
  );
  let lastDate = await driver.readLastDate(page, currentRange);
  if (lastDate) return lastDate;

  const switched = await driver.switchPeriod(page);
  if (switched) {
    await page.waitForTimeout(3_000);
    if (driver.afterSwitch) await driver.afterSwitch(page);
    const previousRange = resolvePreviousVisibleTimecardRange(
      await driver.readVisibleMonthDays(page),
      currentRange,
    );
    lastDate = await driver.readLastDate(page, previousRange);
  }

  return lastDate;
}

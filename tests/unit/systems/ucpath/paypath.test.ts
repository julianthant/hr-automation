import type { Page } from "playwright";
import assert from "node:assert/strict";
import { it } from "vitest";
import { preparePayPathRateChange } from "../../../../src/systems/ucpath/paypath.js";

function payPathForm(transaction: string, retainedDate?: string) {
  const expected = {
    effectiveDate: "08/19/2026",
    oldRate: 18,
    newRate: 18.25,
    comment: "Test compensation adjustment",
  };
  const values = new Map<string, string>([["date", "11/23/2026"], ["rate", "18.000000"]]);
  const interactions: string[] = [];
  let jobDataVisits = 0;
  let dateReloaded = false;
  const control = (key: string) => ({
    async click() {
      interactions.push(`click ${key}`);
      if (key === "Job Data") {
        jobDataVisits += 1;
        dateReloaded = jobDataVisits > 1;
      }
    },
    async fill(value: string) {
      interactions.push(`fill ${key} ${value}`);
      values.set(key, value);
    },
    async inputValue() {
      if (key === "date" && jobDataVisits > 1 && retainedDate) throw new Error("Date is now a display value");
      if (key === "date" && dateReloaded) {
        dateReloaded = false;
        return "11/23/2026";
      }
      const value = values.get(key);
      assert.ok(value !== undefined, `Missing field: ${key}`);
      return value;
    },
    async innerText() {
      return jobDataVisits > 1 && retainedDate
        ? `Job Data\nEffective Date: ${retainedDate}\nCurrent Effective Date: 09/13/2026`
        : transaction;
    },
    async isVisible() { return key !== "date" || jobDataVisits < 2 || !retainedDate; },
    async press() {},
    async waitFor() {},
    async isEnabled() { return true; },
    first: () => control(key),
    filter: () => control(key),
    locator: () => control("rate"),
  });
  const names: Record<string, string> = {
    "Effective Date:": "date",
    "/^Action:?$/i": "action",
    "/^Action Reason:?$/i": "reason",
    "Job Data Comments:": "job comment",
    "Initiator's Comments": "initiator comment",
  };
  const frame = {
    getByRole: (_role: string, { name }: { name: string | RegExp }) => control(names[String(name)] ?? String(name)),
    locator: (selector: string) => control(selector),
  };
  const page = { frameLocator: () => frame } as unknown as Page;

  return { page, expected, interactions };
}

it("prepares PayPath in order and waits for the intended date when Job Data reloads", async () => {
  const { page, expected, interactions } = payPathForm("Transaction ID NEW");
  await preparePayPathRateChange(page, expected, async () => { interactions.push("capture"); });

  assert.deepEqual(interactions, [
    "click Additional Pay Data",
    "click Job Data",
    "fill action PAY",
    "fill reason EQU",
    "fill date 08/19/2026",
    "fill rate 18.25",
    "fill job comment Test compensation adjustment",
    "click Additional Pay Data",
    "fill initiator comment Test compensation adjustment",
    "click Job Data",
    "capture",
    "click Additional Pay Data",
  ]);
});

it("verifies the retained effective date when PayPath renders the sequenced date as text", async () => {
  const { page, expected, interactions } = payPathForm("Transaction ID NEW", "08/19/2026");
  await preparePayPathRateChange(page, expected, async () => { interactions.push("capture"); });
  assert.ok(interactions.includes("capture"));
});

it("leaves an existing pending PayPath transaction untouched", async () => {
  const { page, expected, interactions } = payPathForm("Transaction ID P001234567 Workflow Status Submitted Request Status Pending Approval");
  await assert.rejects(
    preparePayPathRateChange(page, expected, async () => { interactions.push("capture"); }),
    /existing PayPath transaction P001234567 \(Pending Approval\)/,
  );
  assert.deepEqual(interactions, ["click Additional Pay Data"]);
});

import assert from "node:assert/strict";
import type { Page } from "playwright";
import { test, vi } from "vitest";
import { log } from "../../../../src/utils/log.js";
import { buildWorkStudyPlan, parsePayPathJob, parsePayPathReceipt } from "../../../../src/workflows/work-study/enter.js";
import { WorkStudyInputSchema } from "../../../../src/workflows/work-study/schema.js";

test("Work Study dry run prepares the PayPath form with no submit action", () => {
  const input = { emplId: "12345", effectiveDate: "09/13/2026" };
  const page = {} as Page;
  const context = { employeeName: "" };
  const step = vi.spyOn(log, "step").mockImplementation(() => {});
  const stepLabels = () => step.mock.calls.map(([message]) => message).filter((message) => typeof message === "string");
  try {
    const dryRun = WorkStudyInputSchema.parse({ ...input, dryRun: true });
    buildWorkStudyPlan(dryRun, page, context).preview();
    const dryRunSteps = stepLabels();
    assert.ok(dryRunSteps.some((message) => message.includes("Fill Position Data")));
    assert.ok(dryRunSteps.some((message) => message.includes("Fill Initiator's Comments")));
    assert.ok(dryRunSteps.every((message) => !message.endsWith(". Save and Submit")));

    step.mockClear();
    buildWorkStudyPlan(WorkStudyInputSchema.parse(input), page, context).preview();
    assert.ok(stepLabels().some((message) => message.endsWith(". Save and Submit")));
  } finally {
    step.mockRestore();
  }
});

test("PayPath receipt must prove submission of the requested employment record", () => {
  const pending = [
    "Transaction ID\tP001234567",
    "Workflow Status\tSubmitted",
    "Request Status\tPending Approval",
    "Transaction: P001234567, ID: 12345, Empl Record: 1:Pending",
  ].join("\n");
  assert.deepEqual(parsePayPathReceipt(pending, "12345", "1"), {
    transactionNumber: "P001234567",
    requestStatus: "Pending Approval",
  });
  assert.equal(parsePayPathReceipt(pending, "12345", "0"), null);
  assert.equal(parsePayPathReceipt(pending.replace("Submitted", "Saved"), "12345", "1"), null);
  assert.equal(parsePayPathReceipt(pending.replace("Transaction ID\tP001234567", "Transaction ID\tNEW"), "12345", "1"), null);
});

test("PayPath job data identifies the employment record and position together", () => {
  const details = "Employee\tEmpl ID\n\t\t\nEmpl Record\n\n\t\t\n12345\n\t\n1\n\nPosition Data\nPosition Number:\n\t\t\n12004567";
  assert.deepEqual(parsePayPathJob(details), { emplId: "12345", emplRecord: "1", positionNumber: "12004567" });
  assert.equal(parsePayPathJob("Empl ID\t12345\tEmpl Record\t0"), null);
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { salaryCostTransferWorkflow } from "../../../../src/workflows/salary-cost-transfer/workflow.js";

const driver = vi.hoisted(() => ({
  openSalaryCostTransfer: vi.fn(),
  searchSalaryCostTransfer: vi.fn(),
  saveSalaryCostTransfer: vi.fn(),
  enterSalaryCostTransfer: vi.fn(),
  submitSalaryCostTransfer: vi.fn(),
}));

vi.resetModules();
vi.mock("../../../../src/systems/ucpath/salary-cost-transfer.js", () => driver);

const input = { emplId: "10000000", effectiveDate: "09/13/2026", positionNumber: "12345678" };
type Handler = typeof salaryCostTransferWorkflow.config.handler;
type Context = Parameters<Handler>[0];

let trackerDir: string;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 24, 12));
  trackerDir = mkdtempSync(join(tmpdir(), "sct-test-"));
  driver.searchSalaryCostTransfer.mockResolvedValue({ emplRecord: "2", selectedRows: 3 });
  driver.saveSalaryCostTransfer.mockResolvedValue("SCT0000000001");
  driver.enterSalaryCostTransfer.mockResolvedValue(["09/26/2026", "10/10/2026"]);
  driver.submitSalaryCostTransfer.mockResolvedValue("SCT0000000001");
});

afterEach(() => {
  vi.useRealTimers();
  rmSync(trackerDir, { recursive: true, force: true });
});

function context(runId = "local-run") {
  const page = { browserFixture: true };
  const ctx = {
    runId,
    trackerDir,
    signal: new AbortController().signal,
    step: async (_step: string, fn: () => Promise<unknown>) => await fn(),
    skipStep: vi.fn(),
    updateData: vi.fn<(patch: Record<string, unknown>) => void>(),
    page: vi.fn().mockResolvedValue(page),
  };
  return { ctx: ctx as unknown as Context, page, updateData: ctx.updateData };
}

async function loadHandler(): Promise<Handler> {
  const { salaryCostTransferWorkflow } = await import("../../../../src/workflows/salary-cost-transfer/workflow.js");
  return salaryCostTransferWorkflow.config.handler;
}

describe("Salary Cost Transfer workflow", () => {
  it("uses today's date and stops Dry Run at payroll selection before Save", async () => {
    const handler = await loadHandler();
    const { ctx, page, updateData } = context();
    await handler(ctx, { ...input, dryRun: true });
    expect(driver.searchSalaryCostTransfer).toHaveBeenCalledWith(page, {
      emplId: input.emplId,
      positionNumber: input.positionNumber,
      fromDate: input.effectiveDate,
      thruDate: "11/24/2026",
    });
    expect(driver.saveSalaryCostTransfer).not.toHaveBeenCalled();
    expect(driver.submitSalaryCostTransfer).not.toHaveBeenCalled();
    expect(updateData).toHaveBeenLastCalledWith({ dryRun: true, status: "Dry Run Complete" });
  });

  it("stops a live run before Save when UCPath selected payroll for another position", async () => {
    const handler = await loadHandler();
    const error = new Error("UCPath SCT: selecting position 12345678 also selected 2 payroll row(s) for position(s) 87654321.");
    driver.searchSalaryCostTransfer.mockRejectedValueOnce(error);
    await expect(handler(context().ctx, input)).rejects.toBe(error);
    expect(driver.saveSalaryCostTransfer).not.toHaveBeenCalled();
    expect(driver.enterSalaryCostTransfer).not.toHaveBeenCalled();
    expect(driver.submitSalaryCostTransfer).not.toHaveBeenCalled();
  });

  it("saves, validates, and only then publishes the matching submitted ID", async () => {
    const handler = await loadHandler();
    const { ctx, page, updateData } = context();
    await handler(ctx, input);
    expect(driver.saveSalaryCostTransfer).toHaveBeenCalledBefore(driver.enterSalaryCostTransfer);
    expect(driver.enterSalaryCostTransfer).toHaveBeenCalledBefore(driver.submitSalaryCostTransfer);
    expect(driver.submitSalaryCostTransfer).toHaveBeenCalledWith(page, "SCT0000000001");
    expect(updateData).toHaveBeenCalledWith({ draftId: "SCT0000000001", status: "Draft Saved" });
    expect(updateData).toHaveBeenLastCalledWith({
      transactionId: "SCT0000000001",
      status: "Pending Approval",
    });
  });

  it("keeps the draft ID and blocks a repeat after an unconfirmed submit", async () => {
    const handler = await loadHandler();
    driver.submitSalaryCostTransfer.mockRejectedValueOnce(new Error("Receipt timed out"));
    const { ctx, updateData } = context();
    await expect(handler(ctx, input)).rejects.toThrow("Receipt timed out");
    expect(updateData.mock.calls.some(([patch]) => "transactionId" in patch)).toBe(false);
    await expect(handler(context("retry").ctx, input)).rejects.toThrow("Review SCT0000000001");
    expect(driver.saveSalaryCostTransfer).toHaveBeenCalledTimes(1);
    expect(driver.submitSalaryCostTransfer).toHaveBeenCalledTimes(1);
  });
});

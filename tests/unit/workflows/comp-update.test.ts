import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loginToNewKronos } from "../../../src/infra/auth/login.js";
import { hasPositiveDailyHours, readRecentTimecardHours } from "../../../src/systems/new-kronos/navigate.js";
import { readWorkforceJobHistory, type WorkforceJobHistoryRow } from "../../../src/systems/ucpath/job-summary.js";
import { openPayPathJob, preparePayPathRateChange, submitPayPath } from "../../../src/systems/ucpath/paypath.js";
import { readPersonOrgAssignments } from "../../../src/systems/ucpath/person-org-summary.js";
import { evaluateCompUpdateHistory } from "../../../src/workflows/comp-update/eligibility.js";

vi.mock("../../../src/infra/auth/login.js", { spy: true });
vi.mock("../../../src/systems/new-kronos/navigate.js", { spy: true });
vi.mock("../../../src/systems/ucpath/job-summary.js", { spy: true });
vi.mock("../../../src/systems/ucpath/paypath.js", { spy: true });
vi.mock("../../../src/systems/ucpath/person-org-summary.js", { spy: true });

vi.resetModules();

let compUpdateWorkflow: typeof import("../../../src/workflows/comp-update/index.js")["compUpdateWorkflow"];
beforeAll(async () => {
  ({ compUpdateWorkflow } = await import("../../../src/workflows/comp-update/index.js"));
});

const hire: WorkforceJobHistoryRow = {
  effectiveDate: "12/01/2025",
  sequence: 0,
  jobCode: "004920",
  positionNumber: "10000001",
  hourlyRate: 18,
  action: "Hire",
  actionReason: "HIR",
};

describe("Comp Update eligibility", () => {
  it("adds exactly 70 calendar days to the first STDT 3 hire or promotion", () => {
    expect(evaluateCompUpdateHistory([hire])).toEqual({
      stdt3StartDate: "12/01/2025", effectiveDate: "02/09/2026", reason: null,
    });
    expect(evaluateCompUpdateHistory([
      { ...hire, effectiveDate: "10/04/2026", action: "Transfer", actionReason: "PRO" },
      { ...hire, effectiveDate: "07/01/2026", jobCode: "004921" },
    ])).toEqual({ stdt3StartDate: "10/04/2026", effectiveDate: "12/13/2026", reason: null });
  });

  it.each([
    [{ jobCode: "004919", action: "Transfer", actionReason: "PRO" }, "Promotion to STDT 4"],
    [{ action: "Posn Chg", positionNumber: "10000002" }, "Position change"],
    [{ hourlyRate: 18.25 }, "Hourly rate change"],
    [{ action: "Transfer", actionReason: "LAT" }, "LAT action"],
  ])("blocks a later change even on the same effective date", (change, reason) => {
    expect(evaluateCompUpdateHistory([{ ...hire, ...change, sequence: 1 }, hire]).reason).toContain(reason);
  });

  it("ignores a Posn Chg action when the position and hourly rate stay the same", () => {
    const mailCodeChange = { ...hire, action: "Posn Chg", actionReason: "MCD", sequence: 1 };
    expect(evaluateCompUpdateHistory([mailCodeChange, hire]).reason).toBeNull();
  });

  it("requires a verified hourly rate from the start of STDT 3 through the rest of the history", () => {
    expect(() => evaluateCompUpdateHistory([{ ...hire, hourlyRate: null }])).toThrow("hourly rate");
    expect(() => evaluateCompUpdateHistory([hire, { ...hire, sequence: 1, hourlyRate: null }])).toThrow("hourly rate");
  });

  it("rejects invalid dates and duplicate effective sequences", () => {
    expect(() => evaluateCompUpdateHistory([{ ...hire, effectiveDate: "02/30/2026" }])).toThrow("Invalid Workforce");
    expect(() => evaluateCompUpdateHistory([hire, hire])).toThrow("duplicate rows");
  });

  it("requires positive logged daily totals rather than zero or unverified entries", () => {
    expect(hasPositiveDailyHours(["", "0:00", "-1:15"])).toBe(false);
    expect(hasPositiveDailyHours(["", "0:15"])).toBe(true);
    expect(hasPositiveDailyHours(["2.50"])).toBe(true);
    expect(() => hasPositiveDailyHours([undefined])).toThrow("Unreadable Daily hours");
  });
});

describe("Comp Update workflow", () => {
  const emplId = "10000000";
  const page = {} as Page;
  const hdhJob = {
    emplRecord: "0", effectiveDate: "12/01/2025", hrStatus: "Active", businessUnit: "SDCMP",
    positionNumber: hire.positionNumber, deptId: "000412", department: "Housing/Dining/Hospitality",
    jobCode: hire.jobCode, jobCodeDescription: "STDT 3", expectedJobEndDate: "", fte: "", emplClass: "",
  };
  let trackerDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    trackerDir = mkdtempSync(join(tmpdir(), "comp-update-"));
    vi.mocked(readPersonOrgAssignments).mockResolvedValue({ name: "Test Employee", assignments: [hdhJob] });
    vi.mocked(readWorkforceJobHistory).mockImplementation(async (_page, _eid, _record, capture) => {
      await capture("workforce-job-summary-actions");
      await capture("workforce-job-summary-job-information");
      return [hire];
    });
    vi.mocked(loginToNewKronos).mockResolvedValue(true);
    vi.mocked(readRecentTimecardHours).mockImplementation(async (_page, _eid, capture) => {
      await capture("current");
      await capture("previous");
      return { current: false, previous: true };
    });
    vi.mocked(openPayPathJob).mockResolvedValue(undefined);
    vi.mocked(preparePayPathRateChange).mockImplementation(async (_page, _data, capture) => { await capture(); });
    vi.mocked(submitPayPath).mockResolvedValue({ transactionNumber: "P001234567", requestStatus: "Pending Approval" });
  });

  afterEach(() => rmSync(trackerDir, { force: true, recursive: true }));

  function run(dryRun = false) {
    const context = {
      trackerDir,
      page: vi.fn(async () => page),
      step: async <T>(_name: string, step: () => Promise<T>) => step(),
      updateData: vi.fn(),
      skipStep: vi.fn(),
      screenshot: vi.fn(),
    };
    const result = compUpdateWorkflow.config.handler(
      context as unknown as Parameters<typeof compUpdateWorkflow.config.handler>[0],
      { emplId, dryRun },
    );
    return { context, result };
  }

  it("submits once, takes both audit screenshots and reuses the verified receipt on retry", async () => {
    const first = run();
    await first.result;
    const stages = [readPersonOrgAssignments, readWorkforceJobHistory, loginToNewKronos, readRecentTimecardHours];
    const callOrder = stages.map((stage) => vi.mocked(stage).mock.invocationCallOrder[0]);
    expect(callOrder.every(Number.isFinite)).toBe(true);
    expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
    expect(openPayPathJob).toHaveBeenCalledWith(page, expect.objectContaining({ emplId, emplRecord: "0", positionNumber: hire.positionNumber }));
    expect(preparePayPathRateChange).toHaveBeenCalledWith(page, {
      effectiveDate: "02/09/2026", oldRate: 18, newRate: 18.25,
      comment: "Pay Increase to $18.25 based on 10 weeks in STDT 3 position effective 02/09/2026.",
    }, expect.any(Function));
    expect(first.context.screenshot).toHaveBeenCalledWith(expect.objectContaining({
      label: "workforce-job-summary-job-information", systems: ["ucpath"],
    }));
    for (const period of ["current", "previous"]) {
      expect(first.context.screenshot).toHaveBeenCalledWith(expect.objectContaining({
        label: `comp-update-kronos-${period}-pay-period`, systems: ["new-kronos"], centerSelector: ".emp-nav-id",
      }));
    }
    expect(first.context.screenshot).toHaveBeenCalledWith(expect.objectContaining({
      label: "comp-update-paypath-submitted", systems: ["ucpath"],
    }));
    expect(first.context.updateData).toHaveBeenCalledWith(expect.objectContaining({ transactionNumber: "P001234567" }));
    const second = run();
    await second.result;
    expect(second.context.updateData).toHaveBeenCalledWith({ outcome: "Previously submitted" });
    expect(submitPayPath).toHaveBeenCalledTimes(1);
  });

  it("uses the only active HDH record alongside active non-HDH and inactive HDH jobs", async () => {
    vi.mocked(readPersonOrgAssignments).mockResolvedValue({
      name: "Test Employee",
      assignments: [
        { ...hdhJob, emplRecord: "1", department: "Qualcomm Institute" },
        { ...hdhJob, emplRecord: "2", hrStatus: "Inactive" },
        hdhJob,
      ],
    });

    await run(true).result;

    expect(readWorkforceJobHistory).toHaveBeenCalledWith(page, emplId, "0", expect.any(Function));
    expect(openPayPathJob).toHaveBeenCalledWith(page, expect.objectContaining({ emplId, emplRecord: "0" }));
  });

  it("stops before looking up history when another HDH record is active at a different job title", async () => {
    vi.mocked(readPersonOrgAssignments).mockResolvedValue({
      name: "Test Employee",
      assignments: [hdhJob, { ...hdhJob, emplRecord: "1", jobCode: "004919", jobCodeDescription: "STDT 4" }],
    });

    await expect(run(true).result).rejects.toThrow("multiple active HDH employment records");
    expect(readWorkforceJobHistory).not.toHaveBeenCalled();
    expect(openPayPathJob).not.toHaveBeenCalled();
  });

  it("skips PayPath when no hours are logged", async () => {
    vi.mocked(readRecentTimecardHours).mockResolvedValue({ current: false, previous: false });
    const { context, result } = run();
    await result;
    expect(context.updateData).toHaveBeenCalledWith({ outcome: "No logged hours in either pay period" });
    expect(openPayPathJob).not.toHaveBeenCalled();
  });

  it("prepares but does not reserve or submit in a dry run", async () => {
    const dry = run(true);
    await dry.result;
    expect(dry.context.screenshot).toHaveBeenCalledWith(expect.objectContaining({ label: "comp-update-paypath-additional-pay-data" }));
    expect(submitPayPath).not.toHaveBeenCalled();
    await run().result;
    expect(submitPayPath).toHaveBeenCalledTimes(1);
  });

  it("blocks a retry when Save and Submit may already have succeeded", async () => {
    vi.mocked(submitPayPath).mockRejectedValueOnce(new Error("Disconnected after click"));
    await expect(run().result).rejects.toThrow("Disconnected");
    await expect(run().result).rejects.toThrow("Reconcile its outcome");
    expect(submitPayPath).toHaveBeenCalledTimes(1);
  });
});

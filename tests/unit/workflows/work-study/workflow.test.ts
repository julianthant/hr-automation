import assert from "node:assert/strict";
import { test, vi } from "vitest";
import * as auth from "../../../../src/infra/auth/login.js";
import * as kronos from "../../../../src/systems/new-kronos/navigate.js";
import { ActionPlan } from "../../../../src/systems/ucpath/action-plan.js";
import * as personOrg from "../../../../src/systems/ucpath/person-org-summary.js";
import * as payPath from "../../../../src/workflows/work-study/enter.js";
import { workStudyWorkflow } from "../../../../src/workflows/work-study/workflow.js";

test.for([
  { hrStatus: "Active", verifyOnly: false, expectedStatus: "Y", clockIn: "11/18/2026", entersPayPath: true },
  { hrStatus: "Active", verifyOnly: false, expectedStatus: "Y", clockIn: "10/31/2026", entersPayPath: false },
  { hrStatus: "Active", verifyOnly: false, expectedStatus: "Y", clockIn: null, entersPayPath: false },
  { hrStatus: "Active", verifyOnly: true, expectedStatus: "Y", entersPayPath: false },
  { hrStatus: "Inactive", verifyOnly: true, expectedStatus: "N", entersPayPath: false },
  { hrStatus: "Inactive", verifyOnly: false, expectedStatus: "N", entersPayPath: false, error: /PayPath was skipped/ },
  { hrStatus: "", verifyOnly: false, entersPayPath: false, error: /Unrecognized UCPath HR status/ },
])("Work Study checks $hrStatus with verifyOnly=$verifyOnly", async (scenario, ctx) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-24T04:00:00Z"));
  ctx.onTestFinished(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const emplId = "10012345";
  const emplRecord = "1";
  const positionNumber = "40012345";
  const page = {} as never;
  const search = vi.spyOn(personOrg, "searchByEid").mockResolvedValue({
    emplId, emplRecord, positionNumber, hrStatus: scenario.hrStatus,
    name: "Test Employee", lastName: "Employee", businessUnit: "SDCMP",
    jobCode: "004921", jobCodeDescription: "STDT 2",
  });
  const actionPlan = new ActionPlan();
  const execute = vi.spyOn(actionPlan, "execute").mockResolvedValue(undefined);
  const plan = vi.spyOn(payPath, "buildWorkStudyPlan").mockReturnValue(actionPlan);
  vi.spyOn(auth, "loginToUCPath").mockResolvedValue(true);
  vi.spyOn(auth, "loginToNewKronos").mockResolvedValue(true);
  const readClockIn = vi.spyOn(kronos, "readLastTimecardWorkDate").mockResolvedValue({ lastDateWorked: scenario.clockIn ?? null, lastClockInDate: scenario.clockIn ?? null });
  const data: Record<string, unknown> = {};
  const skipStep = vi.fn();
  const handlerContext = {
    page: async (system: string) => {
      assert.ok(system === "ucpath" || system === "new-kronos");
      return page;
    },
    step: async (_name: string, fn: () => Promise<unknown>) => fn(),
    updateData: (patch: Record<string, unknown>) => Object.assign(data, patch),
    skipStep,
  };
  const input = { emplId, emplRecord, effectiveDate: "09/13/2026", verifyOnly: scenario.verifyOnly };
  const run = workStudyWorkflow.config.handler(handlerContext as never, input);
  if (scenario.error) await assert.rejects(run, scenario.error);
  else await run;

  assert.deepEqual(workStudyWorkflow.config.systems.map(system => system.id), ["ucpath", "new-kronos"]);
  assert.deepEqual(search.mock.calls, [[page, emplId, { emplRecord, positionNumber: undefined }]]);
  assert.equal(data.activeStatus, scenario.expectedStatus);
  assert.equal(plan.mock.calls.length, scenario.entersPayPath ? 1 : 0);
  assert.equal(execute.mock.calls.length, scenario.entersPayPath ? 1 : 0);
  const didCheckKronos = !scenario.verifyOnly && !scenario.error;
  assert.deepEqual(readClockIn.mock.calls.map(call => call.slice(0, 4)), didCheckKronos ? [[page, emplId, "09/13/2026", "11/23/2026"]] : []);
  if (didCheckKronos) {
    assert.equal(data.kronosStatus, scenario.entersPayPath ? "Current-month clock-in verified" : "No current-month clock-in");
  }
  assert.deepEqual(skipStep.mock.calls, scenario.verifyOnly
    ? [["kronos-clock-in"], ["transaction"]]
    : didCheckKronos && !scenario.entersPayPath ? [["transaction"]] : []);
  if (scenario.entersPayPath) {
    assert.deepEqual(plan.mock.calls[0]?.[0], input);
    assert.deepEqual(plan.mock.calls[0]?.[2].verifiedAssignment, { emplRecord, positionNumber });
  }
});

test("A filed-transaction audit uses Kronos and skips PayPath", async (ctx) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-23T20:00:00Z"));
  ctx.onTestFinished(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  vi.spyOn(auth, "loginToNewKronos").mockResolvedValue(true);
  const readClockIn = vi.spyOn(kronos, "readLastTimecardWorkDate").mockResolvedValue({ lastDateWorked: null, lastClockInDate: null });
  const payPathPlan = vi.spyOn(payPath, "buildWorkStudyPlan");
  const page = {} as never;
  const data: Record<string, unknown> = {};
  const skipStep = vi.fn();
  await workStudyWorkflow.config.handler({
    page: async (system: string) => {
      assert.equal(system, "new-kronos");
      return page;
    },
    updateData: (patch: Record<string, unknown>) => Object.assign(data, patch),
    step: async (_name: string, fn: () => Promise<unknown>) => fn(),
    skipStep,
  } as never, { emplId: "10012345", effectiveDate: "09/13/2026", auditTransactionNumber: "P000000999" });
  assert.deepEqual(readClockIn.mock.calls.map(call => call.slice(0, 4)), [[page, "10012345", "09/13/2026", "11/23/2026"]]);
  assert.equal(data.auditTransactionNumber, "P000000999");
  assert.equal(data.kronosStatus, "No current-month clock-in");
  assert.deepEqual(skipStep.mock.calls, [["ucpath-auth"], ["active-status"], ["transaction"]]);
  assert.equal(payPathPlan.mock.calls.length, 0);
});

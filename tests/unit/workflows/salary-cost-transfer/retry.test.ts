import type { Page } from "playwright";
import { beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => {
  vi.resetModules();
  const state = {
    status: "Initiated",
    id: "SCT0000000123",
    dialog: "",
    message: "",
    onMessages: false,
  };
  return {
    state,
    submit: vi.fn(),
    validate: vi.fn(),
    review: vi.fn(),
    receipt: vi.fn(),
    dismiss: vi.fn(),
  };
});

vi.mock("../../../../src/systems/ucpath/navigate.js", () => ({
  dismissPeopleSoftDialog: fixture.dismiss,
  readPeopleSoftDialogText: async () => fixture.state.dialog,
  waitForPeopleSoftProcessing: async () => {},
}));

vi.mock("../../../../src/systems/ucpath/selectors.js", () => ({
  getContentFrame: () => ({}),
  salaryCostTransfer: {
    processing: () => ({ first: () => ({ waitFor: async () => {} }) }),
    errors: () => ({ allTextContents: async () => [] }),
    submit: () => ({ click: fixture.submit, isEnabled: async () => true }),
    validate: () => ({ click: fixture.validate }),
    validationTab: () => ({ click: async () => { fixture.state.onMessages = true; } }),
    validationMessages: () => ({
      inputValue: async () => fixture.state.message,
      isVisible: async () => fixture.state.onMessages,
    }),
    reviewTab: () => ({ click: fixture.review }),
    transferStatus: () => ({
      innerText: async () => fixture.state.status,
      filter: () => ({ waitFor: async () => {
        if (fixture.state.status !== "Submitted") throw new Error("Submitted status unavailable");
      } }),
    }),
    draftId: () => ({ innerText: async () => fixture.state.id }),
    pendingReceipt: () => ({ innerText: fixture.receipt }),
  },
}));

const page = {} as Page;
const draftId = "SCT0000000123";
const serviceError = "Combination Code Validation Failed with reason: Communication Error - Web service Error (31001,94)";

function rejectSubmission(message: string): void {
  fixture.state.dialog = "*** There are errors on this page *** (18112, 1032)";
  fixture.state.onMessages = true;
  fixture.state.message = message;
}

let submitSalaryCostTransfer: typeof import("../../../../src/systems/ucpath/salary-cost-transfer.js")["submitSalaryCostTransfer"];

beforeEach(async () => {
  ({ submitSalaryCostTransfer } = await import("../../../../src/systems/ucpath/salary-cost-transfer.js"));
  vi.resetAllMocks();
  Object.assign(fixture.state, { status: "Initiated", id: draftId, dialog: "", message: "", onMessages: false });
  fixture.dismiss.mockImplementation(async () => {
    fixture.state.dialog = "";
    return true;
  });
  fixture.review.mockImplementation(async () => {
    fixture.state.onMessages = false;
  });
  fixture.validate.mockImplementation(async () => {
    fixture.state.message = "";
  });
  fixture.receipt.mockResolvedValue(`Run Cntl: ${draftId}, Pending`);
});

it("revalidates the existing draft and resubmits after the confirmed service error", async () => {
  fixture.submit.mockImplementationOnce(async () => { rejectSubmission(serviceError); })
    .mockImplementationOnce(async () => { fixture.state.status = "Submitted"; });

  await expect(submitSalaryCostTransfer(page, draftId)).resolves.toBe(draftId);

  expect(fixture.submit).toHaveBeenCalledTimes(2);
  expect(fixture.validate).toHaveBeenCalledTimes(1);
  expect(fixture.validate.mock.invocationCallOrder[0]).toBeGreaterThan(fixture.submit.mock.invocationCallOrder[0]);
  expect(fixture.validate.mock.invocationCallOrder[0]).toBeLessThan(fixture.submit.mock.invocationCallOrder[1]);
});

it("surfaces an unrelated validation error without resubmitting", async () => {
  fixture.submit.mockImplementationOnce(async () => { rejectSubmission("Budget is closed"); });

  await expect(submitSalaryCostTransfer(page, draftId)).rejects.toThrow("Budget is closed");
  expect(fixture.submit).toHaveBeenCalledTimes(1);
  expect(fixture.validate).not.toHaveBeenCalled();
});

it("checks the saved draft ID again before retrying", async () => {
  fixture.submit.mockImplementationOnce(async () => { rejectSubmission(serviceError); });
  fixture.review.mockImplementationOnce(async () => {
    fixture.state.onMessages = false;
    fixture.state.id = "SCT0000000999";
  });

  await expect(submitSalaryCostTransfer(page, draftId)).rejects.toThrow("SCT0000000999");
  expect(fixture.submit).toHaveBeenCalledTimes(1);
  expect(fixture.validate).not.toHaveBeenCalled();
});

it("leaves a missing approval receipt for reconciliation without resubmitting", async () => {
  fixture.submit.mockImplementationOnce(async () => { fixture.state.status = "Submitted"; });
  fixture.receipt.mockRejectedValueOnce(new Error("Approval receipt timed out"));

  await expect(submitSalaryCostTransfer(page, draftId)).rejects.toThrow("Approval receipt timed out");
  expect(fixture.submit).toHaveBeenCalledTimes(1);
  expect(fixture.validate).not.toHaveBeenCalled();
});

it("stops after one resubmission when the service error persists", async () => {
  fixture.submit.mockImplementation(async () => { rejectSubmission(serviceError); });

  await expect(submitSalaryCostTransfer(page, draftId)).rejects.toThrow("31001,94");
  expect(fixture.submit).toHaveBeenCalledTimes(2);
  expect(fixture.validate).toHaveBeenCalledTimes(1);
});

it("also retries the confirmed service error during same-draft revalidation", async () => {
  fixture.submit.mockImplementationOnce(async () => { rejectSubmission(serviceError); })
    .mockImplementationOnce(async () => { fixture.state.status = "Submitted"; });
  fixture.validate.mockImplementationOnce(async () => { rejectSubmission(serviceError); });

  await expect(submitSalaryCostTransfer(page, draftId)).resolves.toBe(draftId);
  expect(fixture.validate).toHaveBeenCalledTimes(2);
  expect(fixture.submit).toHaveBeenCalledTimes(2);
});

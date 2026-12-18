import { privateValue } from "@hr-automation/platform/private-data";
import { describe, test, beforeAll, beforeEach, vi } from "vitest";
import assert from "node:assert/strict";

const mocks = vi.hoisted(() => ({
  findTerminationTransactionStatus: vi.fn(),
  deletePendingTransaction: vi.fn(),
}));

vi.resetModules();

vi.mock("@hr-automation/systems/ucpath", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hr-automation/systems/ucpath")>()),
  findTerminationTransactionStatus: mocks.findTerminationTransactionStatus,
  deletePendingTransaction: mocks.deletePendingTransaction,
}));

let runTransactionCheck: typeof import(
  "@hr-automation/workflows/separations/steps/transaction-check"
)["runTransactionCheck"];

beforeAll(async () => {
  ({ runTransactionCheck } = await import(
    "@hr-automation/workflows/separations/steps/transaction-check"
  ));
});

const EID = "10779506";

function makeCtx() {
  const page = {};
  return {
    page: vi.fn(async () => page),
    screenshot: vi.fn(async () => {}),
    recordData: vi.fn(),
    page$: page,
  } as never;
}

function ter(overrides: Partial<{
  found: boolean;
  transactionId: string;
  approvalStatus: string;
  effectiveDate: string;
  priorTerminationSkipped: boolean;
}>) {
  return {
    found: false,
    transactionId: "",
    approvalStatus: "",
    effectiveDate: "",
    ...overrides,
  };
}

beforeEach(() => {
  mocks.findTerminationTransactionStatus.mockReset();
  mocks.deletePendingTransaction.mockReset();
  mocks.deletePendingTransaction.mockResolvedValue(0);
});

describe("runTransactionCheck — approved-reuse (concern 1)", () => {
  test("APPROVED TER → reuse, and NO pending sweep", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(
      ter({ found: true, transactionId: "T1", approvalStatus: "Approved", effectiveDate: "06/20/2026" }),
    );
    const result = await runTransactionCheck(makeCtx(), EID, {
      dryRun: false,
      separationDate: "06/19/2026",
    });
    assert.deepEqual(result, { status: "approved", transactionNumber: "T1" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 0, "approved path must not sweep");
  });
});

describe("runTransactionCheck — pending sweep (concern 2)", () => {
  test("PENDING TER visible in SS Smart HR → sweep, status pending-deleted", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(
      ter({ found: true, transactionId: "T1", approvalStatus: "Pending", effectiveDate: "06/20/2026" }),
    );
    mocks.deletePendingTransaction.mockResolvedValue(1);
    const result = await runTransactionCheck(makeCtx(), EID, { dryRun: false });
    assert.deepEqual(result, { status: "pending-deleted", transactionId: "T1" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 1);
    assert.equal(mocks.deletePendingTransaction.mock.calls[0][1], EID, "swept by EID");
  });

  test("REGRESSION: SS Smart HR found NOTHING but a stale pending exists in the grid → still swept", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(ter({ found: false }));
    mocks.deletePendingTransaction.mockResolvedValue(1);
    const result = await runTransactionCheck(makeCtx(), EID, {
      dryRun: false,
      separationDate: "06/19/2026",
    });
    assert.deepEqual(result, { status: "pending-deleted", transactionId: "" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 1, "sweep runs even when the search found nothing");
  });

  test("prior-job termination flagged (priorTerminationSkipped) → still attempts the sweep; empty grid → none", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(
      ter({ found: false, priorTerminationSkipped: true, effectiveDate: "01/01/2025" }),
    );
    mocks.deletePendingTransaction.mockResolvedValue(0);
    const result = await runTransactionCheck(makeCtx(), EID, {
      dryRun: false,
      separationDate: "06/19/2026",
    });
    assert.deepEqual(result, { status: "none" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 1, "sweep attempted before create");
  });

  test("multiple stale pendings deleted → count reflected, status pending-deleted", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(ter({ found: false }));
    mocks.deletePendingTransaction.mockResolvedValue(2);
    const result = await runTransactionCheck(makeCtx(), EID, { dryRun: false });
    assert.deepEqual(result, { status: "pending-deleted", transactionId: "" });
  });

  test("other status (Denied) with no pending in grid → none, sweep attempted", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(
      ter({ found: true, transactionId: "T9", approvalStatus: "Denied", effectiveDate: "06/20/2026" }),
    );
    mocks.deletePendingTransaction.mockResolvedValue(0);
    const result = await runTransactionCheck(makeCtx(), EID, { dryRun: false });
    assert.deepEqual(result, { status: "none" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 1);
  });
});

describe("runTransactionCheck — dry-run guards the mutation", () => {
  test("PENDING TER + dry-run → no sweep, status pending-skipped-dryrun", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(
      ter({ found: true, transactionId: "T1", approvalStatus: "Pending", effectiveDate: "06/20/2026" }),
    );
    const result = await runTransactionCheck(makeCtx(), EID, { dryRun: true });
    assert.deepEqual(result, { status: "pending-skipped-dryrun", transactionId: "T1" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 0, "dry-run never deletes");
  });

  test("nothing found + dry-run → none, no sweep", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(ter({ found: false }));
    const result = await runTransactionCheck(makeCtx(), EID, { dryRun: true });
    assert.deepEqual(result, { status: "none" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 0);
  });

  test("APPROVED + dry-run → reuse, no sweep", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(
      ter({ found: true, transactionId: "T1", approvalStatus: "Approved", effectiveDate: "06/20/2026" }),
    );
    const result = await runTransactionCheck(makeCtx(), EID, { dryRun: true });
    assert.deepEqual(result, { status: "approved", transactionNumber: "T1" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 0);
  });
});


describe("job-scoped separation check", () => {
  test("never deletes other concurrent jobs when no matching transaction exists", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(ter({ found: false }));
    const job = { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), jobCode: "004920" };
    assert.deepEqual(await runTransactionCheck(makeCtx(), EID, { dryRun: false, job, effectiveDate: "09/02/2026", expectedComments: "canonical" }), { status: "none" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 0);
    const options = mocks.findTerminationTransactionStatus.mock.calls[0][2] as { job: typeof job; expectedComments: string };
    assert.equal(options.job, job);
    assert.equal(options.expectedComments, "canonical");
  });
  test("reuses the matching pending job without deleting it", async () => {
    mocks.findTerminationTransactionStatus.mockResolvedValue(ter({ found: true, transactionId: "T002230487", approvalStatus: "Pending" }));
    const job = { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), jobCode: "004920" };
    assert.deepEqual(await runTransactionCheck(makeCtx(), EID, { dryRun: false, job, effectiveDate: "09/02/2026", expectedComments: "canonical" }), { status: "pending-reused", transactionNumber: "T002230487" });
    assert.equal(mocks.deletePendingTransaction.mock.calls.length, 0);
  });
});

import { privateValue } from "../../../../src/private-data.js";
import { describe, it, beforeAll, beforeEach, vi } from "vitest";
import assert from "node:assert/strict";

/**
 * Regression pins for the separations DRY-RUN guard (added 2026-06-17).
 *
 * Separations has TWO irreversible writes — the UCPath Smart HR submit
 * (`runUcpathTransaction` → `clickSaveAndSubmit`) and the Kuali finalization
 * save (`runKualiFinalize`). The `dryRun` flag halts the handler after the
 * READ path (extraction + Kronos search + Job Summary fetch + date
 * reconciliation) and BEFORE either write, so the workflow can be e2e-tested
 * live (3 real Duos) without terminating a real employee or finalizing a
 * Kuali document.
 *
 * Three layers are pinned:
 *   1. Schema  — `dryRun` MUST survive `schema.parse`. Zod strips unknown keys,
 *      so an undeclared `dryRun` would be silently dropped → a REAL termination.
 *      This is the catastrophic-regression guard.
 *   2. Handler — with `dryRun`, neither mutating step function is called, the
 *      three remaining steps are skipped, and `data` is stamped
 *      `status:"Dry Run Complete"` + `dryRun:true`; without it, both writes ARE
 *      called (proves the flag GATES the writes, not something else).
 *   3. Registry — the dashboard `supportsDryRun` toggle is enabled for
 *      separations (and only for workflows that actually have a guard).
 *
 * The handler is driven DIRECTLY with a hand-rolled ctx (no kernel / no auth /
 * no browser / no JSONL — the real `.tracker/separations-*.jsonl` is never
 * touched). The five step functions are mocked at the module boundary; the two
 * mutating ones are spies. The kernel's own wiring (auth gating, batch,
 * tracker emission) is already covered by `workflow.test.ts` — here we exercise
 * only the guard logic that lives in the real handler closure.
 */

// Hoisted above the ESM imports below: the step-function spies (referenced by
// the vi.mock factories) and the TIMEKEEPER_NAME env getTimekeeperName() reads.
const mocks = vi.hoisted(() => {
  process.env.TIMEKEEPER_NAME = "Test Timekeeper";
  return {
    runKualiExtract: vi.fn(),
    runKronosSearch: vi.fn(),
    runNewKronosTimecard: vi.fn(),
    runTransactionCheck: vi.fn(),
    runUcpathJobSummary: vi.fn(),
    runUcpathTransaction: vi.fn(),
    runKualiFinalize: vi.fn(),
    // Job Summary re-fetch the handler runs after an identity-check EID
    // correction (real fn navigates UCPath — stub it).
    getJobSummaryIdentity: vi.fn(),
    readSeparationHireDate: vi.fn(),
    readJobMatchingKualiTitle: vi.fn(),
    // Kuali name write the identity-check "similar" branch makes (real fn drives
    // a live Kuali form — stub it).
    updateEmployeeName: vi.fn(),
    updateLastDayWorked: vi.fn(),
    // Separation Date write-back (real fn drives a live Kuali form — stub it).
    // Live runs now write the derived Separation Date back when it differs.
    updateSeparationDate: vi.fn(),
    // Kuali timekeeper-name fill on the kronos-search SKIP path (the real fn
    // drives a live Kuali form — stub it). A rejection here must FAIL the run
    // loud (no fallback for the required Timekeeper Name field).
    fillTimekeeperTasks: vi.fn(),
    readTransactionNumber: vi.fn(),
  };
});

// This repo's vitest runs single-fork with a SHARED module cache, so a static
// top-level `import` of the workflow would bind the REAL step functions before
// the mocks apply (same gotcha documented in tests/unit/workflows/ocr/
// workflow.test.ts). `vi.resetModules()` + a dynamic `import()` in the loader
// below makes the mock intercepts land before `workflow.ts` captures its
// step-function bindings.
vi.resetModules();

vi.mock("../../../../src/workflows/separations/steps/kuali-extract.js", () => ({
  runKualiExtract: mocks.runKualiExtract,
}));
vi.mock("../../../../src/workflows/separations/steps/kronos-search.js", () => ({
  runKronosSearch: mocks.runKronosSearch,
  // The handler also imports runNewKronosTimecard for the identity-check
  // re-fetch — without this the mocked module would export it as undefined.
  runNewKronosTimecard: mocks.runNewKronosTimecard,
}));
vi.mock("../../../../src/workflows/separations/steps/transaction-check.js", () => ({
  runTransactionCheck: mocks.runTransactionCheck,
}));
vi.mock("../../../../src/workflows/separations/steps/ucpath-job-summary.js", () => ({
  runUcpathJobSummary: mocks.runUcpathJobSummary,
}));
vi.mock("../../../../src/workflows/separations/steps/ucpath-transaction.js", () => ({
  runUcpathTransaction: mocks.runUcpathTransaction,
}));
vi.mock("../../../../src/workflows/separations/steps/kuali-finalize.js", () => ({
  runKualiFinalize: mocks.runKualiFinalize,
}));
// Preserve every real new-kronos export (NEW_KRONOS_URL is read by the
// workflow's systems config) and only no-op the best-effort timecard scroll
// the handler calls on the fake page.
vi.mock("../../../../src/systems/new-kronos/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/systems/new-kronos/index.js")>()),
  scrollNewKronosTimecardToDate: vi.fn(async () => {}),
}));
// Stub only the Job Summary re-fetch the handler runs after an EID correction;
// keep every other ucpath export real (the workflow's systems config + types).
vi.mock("../../../../src/systems/ucpath/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/systems/ucpath/index.js")>()),
  getJobSummaryIdentity: mocks.getJobSummaryIdentity,
  readSeparationHireDate: mocks.readSeparationHireDate,
  readJobMatchingKualiTitle: mocks.readJobMatchingKualiTitle,
}));
// Stub only the Kuali name write the identity-check "similar" branch makes on a
// live run; keep every other kuali export real (isVoluntaryTermination, the
// systems config wiring, etc.).
vi.mock("../../../../src/systems/kuali/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/systems/kuali/index.js")>()),
  updateEmployeeName: mocks.updateEmployeeName,
  updateLastDayWorked: mocks.updateLastDayWorked,
  updateSeparationDate: mocks.updateSeparationDate,
  // The handler calls fillTimekeeperTasks directly on the kronos-search SKIP
  // path (non-HDH / prefill / preset) — stub it so the fake page isn't driven,
  // and so a test can make it reject to assert the fail-loud path.
  fillTimekeeperTasks: mocks.fillTimekeeperTasks,
  readTransactionNumber: mocks.readTransactionNumber,
}));

import { INPUT_RUN_REGISTRY } from "../../../../src/dashboard/lib/input-run-registry.js";

// Dynamically loaded AFTER the mocks register (see vi.resetModules above).
let schema: { parse: (v: unknown) => unknown };
let runHandler: (ctx: unknown, input: { docId: string; dryRun?: boolean }) => Promise<void>;

beforeAll(async () => {
  const { separationsWorkflow } = await import(
    "../../../../src/workflows/separations/workflow.js"
  );
  schema = separationsWorkflow.config.schema;
  runHandler = separationsWorkflow.config.handler as unknown as typeof runHandler;
});

// A KualiSeparationData fixture with PAST dates (today is well after Jan 2026)
// so the handler's `validateLastDayWorked` future-date preflight passes, and a
// VOLUNTARY type so reason-code mapping resolves cleanly. `eid` is a VALID
// 8-digit UCPath EID and `employeeName` MATCHES the default fixture's Job
// Summary name below, so the conditional identity-check is SKIPPED (no
// person-lookup) — keeping these tests focused on the dry-run / write-gating
// logic. (The identity-check delegate/correct/fail-loud behavior is covered by
// resolve-eid.test.ts; its handler wiring by the identity-check describe below.)
const KUALI_FIXTURE = {
  employeeName: "Test Employee",
  eid: "10772489",
  lastDayWorked: "01/15/2026",
  separationDate: "01/16/2026",
  terminationType: "Resign",
  location: "",
};

// Default New Kronos phase-1 result. New Kronos not-found
// (`lastPunchDate: null`) makes the handler fall back to the Kuali LDW. The
// Job Summary is no longer part of this result — it's fetched via
// `getJobSummaryIdentity` (mocked separately in beforeEach), now a 2-way
// parallel block (New Kronos + Kuali timekeeper). (Old Kronos is gone.)
const KRONOS_NOT_FOUND = {
  newK: {
    status: "fulfilled" as const,
    value: { found: false, lastPunchDate: null, sickDates: [], holidayDates: [] },
  },
  kualiTimekeeper: { status: "fulfilled" as const, value: undefined },
};

// Job Summary identity fixtures (the primary fetch now lives in
// getJobSummaryIdentity, before identity-check). The default (beforeEach) is a
// FOUND record whose name matches KUALI_FIXTURE so identity-check skips.
const JS_NAME_MISMATCH = { found: true, name: "Totally Different Person", data: null };
const JS_SIMILAR = { found: true, name: "Jayden Balmaceda", data: { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), deptId: "", departmentDescription: "", jobCode: "004920", jobDescription: "STDT 3" } };

const fakePage = { bringToFront: async () => {}, isClosed: () => false } as unknown;

/** Records every value stamped via ctx.updateData + every skipped step. */
interface CtxProbe {
  data: Record<string, unknown>;
  skipped: string[];
}

/**
 * Result the stub `ctx.delegateTo` (person-lookup) returns from the
 * `identity-check` step. Defaults to a `done` run resolving the SAME EID as
 * KUALI_FIXTURE so the verification is a clean match (no correction, no
 * throw) and these tests stay focused on the dry-run / write-gating logic.
 */
type DelegateResult = {
  status: "done" | "failed" | "cancelled" | "pending";
  data?: Record<string, string>;
};

/** A minimal ctx satisfying exactly what the separations handler touches. */
function makeFakeCtx(
  input: Record<string, unknown>,
  opts: { delegateResult?: DelegateResult; skipSteps?: readonly string[] } = {},
): { ctx: unknown; probe: CtxProbe } {
  const data: Record<string, unknown> = { ...input };
  const skipped: string[] = [];
  const delegateResult = opts.delegateResult ?? {
    status: "done" as const,
    data: { emplId: KUALI_FIXTURE.eid },
  };
  const ctx = {
    data,
    runId: "test-run",
    parentRunId: undefined,
    signal: undefined,
    isBatch: false,
    // identity-check step delegates to person-lookup BY NAME to verify the EID.
    delegateTo: async () => ({ workflow: "person-lookup", runId: "stub", itemId: "stub", ...delegateResult }),
    updateData: (patch: Record<string, unknown>) => {
      Object.assign(data, patch);
    },
    recordData: () => {},
    step: async <R>(_name: string, fn: () => Promise<R>) => fn(),
    markStep: () => {},
    skipStep: (name: string) => {
      skipped.push(name);
    },
    shouldSkipStep: (name: string) => (opts.skipSteps ?? []).includes(name),
    parallel: async (tasks: Record<string, () => Promise<unknown>>) => {
      // Not reached (kronos-search is mocked), but mirror allSettled shape.
      const out: Record<string, PromiseSettledResult<unknown>> = {};
      for (const [k, f] of Object.entries(tasks)) {
        try {
          out[k] = { status: "fulfilled", value: await f() };
        } catch (reason) {
          out[k] = { status: "rejected", reason };
        }
      }
      return out;
    },
    page: async () => fakePage,
    session: { page: async () => fakePage },
    screenshot: async () => {},
    reportPhase: () => {},
  };
  return { ctx, probe: { data, skipped } };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readSeparationHireDate.mockResolvedValue("01/01/2025");
  mocks.runKualiExtract.mockResolvedValue(KUALI_FIXTURE);
  mocks.runKronosSearch.mockResolvedValue(KRONOS_NOT_FOUND);
  // transaction-check: default to "no existing termination" (create normally).
  mocks.runTransactionCheck.mockResolvedValue({ status: "none" });
  mocks.runUcpathJobSummary.mockResolvedValue(undefined);
  mocks.runUcpathTransaction.mockResolvedValue({
    transactionNumber: "T999",
    submittedWithoutTxnNumber: false,
  });
  mocks.runKualiFinalize.mockResolvedValue(undefined);
  mocks.runNewKronosTimecard.mockResolvedValue({
    found: false, lastPunchDate: null, sickDates: [], holidayDates: [],
  });
  // getJobSummaryIdentity is now the PRIMARY Job Summary fetch (inline, before
  // identity-check) AND the EID-correction re-fetch. Default: a FOUND record
  // whose name MATCHES KUALI_FIXTURE so identity-check skips on a clean match.
  // Tests that need a mismatch/similar override the FIRST call with
  // mockResolvedValueOnce; the catch-all default then serves the re-fetch.
  mocks.getJobSummaryIdentity.mockResolvedValue({
    found: true,
    name: "Test Employee",
    data: { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), deptId: "", departmentDescription: "", jobCode: "004920", jobDescription: "STDT 3" },
  });
  mocks.updateEmployeeName.mockResolvedValue(undefined);
  mocks.updateLastDayWorked.mockResolvedValue(undefined);
  mocks.updateSeparationDate.mockResolvedValue(undefined);
  mocks.fillTimekeeperTasks.mockResolvedValue(undefined);
  mocks.readJobMatchingKualiTitle.mockRejectedValue(new Error("readJobMatchingKualiTitle was not expected"));
});

describe("SeparationInputSchema (separationsWorkflow.config.schema)", () => {
  it("preserves dryRun:true through parse (NOT stripped)", () => {
    const parsed = schema.parse({ docId: "4131", dryRun: true }) as {
      docId: string;
      dryRun?: boolean;
    };
    assert.equal(parsed.dryRun, true);
  });

  it("preserves dryRun:false through parse", () => {
    const parsed = schema.parse({ docId: "4131", dryRun: false }) as {
      docId: string;
      dryRun?: boolean;
    };
    assert.equal(parsed.dryRun, false);
  });

  it("leaves dryRun undefined when omitted", () => {
    const parsed = schema.parse({ docId: "4131" }) as {
      docId: string;
      dryRun?: boolean;
    };
    assert.equal(parsed.dryRun, undefined);
  });

  it("rejects a non-boolean dryRun", () => {
    assert.throws(() => schema.parse({ docId: "4131", dryRun: "yes" }));
  });

  it("still requires a non-empty docId", () => {
    assert.throws(() => schema.parse({ docId: "", dryRun: true }));
  });

  it("preserves optional emplRecord field for disambiguating concurrent jobs", () => {
    const parsed = schema.parse({ docId: "4709", emplRecord: "3" }) as { docId: string; emplRecord?: string };
    assert.equal(parsed.emplRecord, "3");
  });

  it("strips an unknown key — the exact reason dryRun MUST be declared", () => {
    const parsed = schema.parse({ docId: "4131", notAField: true }) as Record<
      string,
      unknown
    >;
    assert.equal("notAField" in parsed, false);
  });
});

describe("separations handler — dry-run terminal", () => {
  it("does NOT call runUcpathTransaction (the UCPath Smart HR submit) in dry-run", async () => {
    const { ctx } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
  });

  it("does NOT call runKualiFinalize (the Kuali finalization save) in dry-run", async () => {
    const { ctx } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0);
  });

  it("stamps data.status = 'Dry Run Complete' in dry-run", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.status, "Dry Run Complete");
  });

  it("stamps data.dryRun = true in dry-run", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.dryRun, true);
  });

  it("stamps transactionNumber + comments in dry-run (no 'declared but never populated' warn)", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    // Both are declared detailFields. `transactionNumber` is never set on the
    // dry-run path (no UCPath submit runs) and `comments` is only set on the
    // edit-and-resume prefill path, so a fresh dry run leaves both absent and
    // trips the runtime "declared but never populated" populate-warn. The
    // dry-run snapshot must stamp both (mirrors departmentDescription).
    assert.ok("transactionNumber" in probe.data, "transactionNumber stamped in dry-run");
    assert.equal(probe.data.transactionNumber, "");
    assert.ok("comments" in probe.data, "comments stamped in dry-run");
  });

  it("skips the ucpath-transaction step in dry-run", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.ok(probe.skipped.includes("ucpath-transaction"));
  });

  it("skips the kuali-finalization step in dry-run", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.ok(probe.skipped.includes("kuali-finalization"));
  });

  it("still runs the read path (kuali-extraction) in dry-run", async () => {
    const { ctx } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(mocks.runKualiExtract.mock.calls.length, 1);
  });

  it("derives separationDate = last day worked when there's no leave (NOT Kuali's value)", async () => {
    // Default fixture: Kuali LDW 01/15, Kuali sep 01/16, no Kronos punch/leave.
    // New model: separation date falls back (via lastDayWorked) to the Kuali LDW
    // 01/15 — the last day worked — NOT Kuali's separation date 01/16.
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.separationDate, "01/15/2026");
    assert.notEqual(probe.data.separationDate, KUALI_FIXTURE.separationDate);
  });

  it("stamps terminationEffDate = reconciled separationDate + 1 day", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    // Reconciled separation date 01/15/2026 (= last day worked) → 01/16/2026.
    assert.equal(probe.data.terminationEffDate, "01/16/2026");
  });

  it("extends separationDate to the latest sick/holiday date when leave is present", async () => {
    // New Kronos: last punch 01/20, holiday pay 01/26 → separation date 01/26.
    // (Job Summary name matches via the getJobSummaryIdentity default → identity
    // -check skips, keeping the focus on dates.)
    mocks.runKronosSearch.mockResolvedValueOnce({
      newK: {
        status: "fulfilled" as const,
        value: { found: true, lastPunchDate: "01/20/2026", sickDates: [], holidayDates: ["01/26/2026"] },
      },
      kualiTimekeeper: { status: "fulfilled" as const, value: undefined },
    });
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.lastDayWorked, "01/20/2026");
    assert.equal(probe.data.separationDate, "01/26/2026");
    // Term eff = separation date + 1.
    assert.equal(probe.data.terminationEffDate, "01/27/2026");
  });

  it("no longer stamps foundInOldKronos (Old Kronos removed from separations)", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal("foundInOldKronos" in probe.data, false);
  });

  it("New Kronos last physical punch overrides the Kuali Last Day Worked", async () => {
    // New Kronos found a later last punch (01/20) than the Kuali LDW (01/15).
    // (Job Summary name matches via the getJobSummaryIdentity default → identity
    // -check skipped, focus stays on dates.)
    mocks.runKronosSearch.mockResolvedValueOnce({
      newK: {
        status: "fulfilled" as const,
        value: { found: true, lastPunchDate: "01/20/2026", sickDates: [], holidayDates: [] },
      },
      kualiTimekeeper: { status: "fulfilled" as const, value: undefined },
    });
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.lastDayWorked, "01/20/2026");
    // No leave → separation date = the last day worked (the overriding punch),
    // not Kuali's separation date.
    assert.equal(probe.data.separationDate, "01/20/2026");
  });

  it("falls back to the Kuali Last Day Worked when New Kronos has no punch", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.lastDayWorked, KUALI_FIXTURE.lastDayWorked);
  });
});

describe("separations handler — found timecard without a verified last punch", () => {
  for (const item of [
    { docId: "4753", eid: privateValue("id:3c6648fa80011ea0"), name: privateValue("name:a526af6f78c2d193"), positionNumber: privateValue("id:86c05cda34760347") },
    { docId: "4755", eid: privateValue("id:53d4bcaeeae1dcbc"), name: "Hu, Lawrence", positionNumber: privateValue("id:4563e2ea5867053f") },
  ]) {
    it(`rejects #${item.docId}'s empty timecard window before receipt reuse or submission`, async () => {
      mocks.runKualiExtract.mockResolvedValue({
        ...KUALI_FIXTURE, employeeName: item.name, eid: item.eid,
        lastDayWorked: "09/12/2026", separationDate: "09/12/2026",
      });
      mocks.getJobSummaryIdentity.mockResolvedValue({
        found: true, name: item.name,
        data: { emplRecord: "0", positionNumber: item.positionNumber, deptId: "000412",
          departmentDescription: "HOUSING/DINING/HOSPITALITY", jobCode: "004921", jobDescription: "STDT 2" },
      });
      mocks.runKronosSearch.mockResolvedValue({
        newK: { status: "fulfilled", value: { found: true, lastPunchDate: null, sickDates: [], holidayDates: [] } },
        kualiTimekeeper: { status: "fulfilled", value: undefined },
      });
      const { ctx } = makeFakeCtx({ docId: item.docId });
      await assert.rejects(runHandler(ctx, { docId: item.docId }),
        new RegExp(`${item.eid}.*08/01/2026.*no physical punch`));
      assert.equal(mocks.runTransactionCheck.mock.calls.length, 0);
      assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
      assert.equal(mocks.runKualiFinalize.mock.calls.length, 0);
      assert.equal(mocks.updateLastDayWorked.mock.calls.length, 0);
      assert.equal(mocks.updateSeparationDate.mock.calls.length, 0);
    });
  }
});

describe("separationsWorkflow.config.systems (Old Kronos removed)", () => {
  it("declares exactly 3 systems: kuali, new-kronos, ucpath", async () => {
    const { separationsWorkflow } = await import(
      "../../../../src/workflows/separations/workflow.js"
    );
    const ids = separationsWorkflow.config.systems.map((s: { id: string }) => s.id);
    assert.deepEqual(ids, ["kuali", "new-kronos", "ucpath"]);
    assert.equal(ids.includes("old-kronos"), false);
  });
});

describe("separations handler — live (non-dry-run) gates the writes", () => {
  it("DOES call runUcpathTransaction when dryRun is absent", async () => {
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 1);
  });

  it("passes the Kuali Last Day Worked into UCPath when Kronos has no punch", async () => {
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runUcpathTransaction.mock.calls[0][7], "01/15/2026");
  });

  it("passes the reconciled New Kronos punch into the UCPath Last Date Worked field", async () => {
    mocks.runKronosSearch.mockResolvedValueOnce({
      newK: {
        status: "fulfilled",
        value: { found: true, lastPunchDate: "01/20/2026", sickDates: [], holidayDates: [] },
      },
      kualiTimekeeper: { status: "fulfilled", value: undefined },
    });
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runUcpathTransaction.mock.calls[0][7], "01/20/2026");
  });

  it("DOES call runKualiFinalize when dryRun is absent", async () => {
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 1);
  });

  it("does NOT stamp Dry Run Complete when dryRun is absent", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.notEqual(probe.data.status, "Dry Run Complete");
  });

  it("stamps the comments detailField on a live run (no populate warn)", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    // `comments` is a declared detailField only ever populated on the
    // edit-and-resume prefill path. The live final snapshot must stamp it so a
    // fresh run doesn't trip the "declared but never populated" warn (the
    // dry-run path stamps it too — see the dry-run terminal describe above).
    assert.ok("comments" in probe.data, "comments stamped on live run");
  });
});

describe("separations handler — live Separation Date write-back to Kuali", () => {
  it("writes the derived Separation Date back to Kuali when it differs from Kuali's", async () => {
    // Default fixture: Kuali sep 01/16, no Kronos punch/leave → derived sep 01/15
    // (the Kuali LDW) → CHANGED → write-back.
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.updateSeparationDate.mock.calls.length, 1, "Separation Date written back once");
    assert.equal(mocks.updateSeparationDate.mock.calls[0][1], "01/15/2026", "wrote the derived date");
  });

  it("does NOT write the Separation Date back when the derived value matches Kuali's", async () => {
    // No punch (LDW stays Kuali's 01/15, so no LDW write either) + holiday pay on
    // 01/16 → derived sep = max(01/15, 01/16) = 01/16 == Kuali sep 01/16 → no write.
    mocks.runKronosSearch.mockResolvedValueOnce({
      newK: {
        status: "fulfilled" as const,
        value: { found: true, lastPunchDate: "01/15/2026", sickDates: [], holidayDates: ["01/16/2026"] },
      },
      kualiTimekeeper: { status: "fulfilled" as const, value: undefined },
    });
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.updateSeparationDate.mock.calls.length, 0, "no write-back when unchanged");
  });

  it("does NOT write the Separation Date back in dry-run (no Kuali writes at all)", async () => {
    const { ctx } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(mocks.updateSeparationDate.mock.calls.length, 0, "dry-run writes nothing");
  });

  it("rejects a failed timecard read before receipt lookup or either transaction write", async () => {
    mocks.runKronosSearch.mockResolvedValueOnce({
      newK: { status: "rejected", reason: new Error("Go To → Timecard navigation failed") },
      kualiTimekeeper: { status: "fulfilled", value: undefined },
    });
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await assert.rejects(runHandler(ctx, { docId: "4131" }), /Timecard read failed.*10772489.*navigation failed/);
    assert.equal(mocks.runTransactionCheck.mock.calls.length, 0);
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0);
    assert.equal(mocks.updateLastDayWorked.mock.calls.length, 0);
    assert.equal(mocks.updateSeparationDate.mock.calls.length, 0);
  });
});

describe("separations handler — empty transaction number fails the run", () => {
  // Regression for the silent-Done bug: a live run whose UCPath Smart HR submit
  // soft-failed (create/submit rejected, or threw and was caught) returns an
  // empty transactionNumber with submittedWithoutTxnNumber:false. It used to
  // run kuali-finalization (blank-for-manual-entry prep) and then report "Done"
  // — hiding that the transaction was never created. It must now FAIL loud.
  const EMPTY_TXN = { transactionNumber: "", submittedWithoutTxnNumber: false };

  it("throws when the UCPath submit yields no transaction number", async () => {
    mocks.runUcpathTransaction.mockResolvedValueOnce(EMPTY_TXN);
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await assert.rejects(
      () => runHandler(ctx, { docId: "4131" }),
      /No UCPath transaction number for doc #4131/,
    );
  });

  it("still runs kuali-finalization (blank-for-manual-entry prep) before failing", async () => {
    mocks.runUcpathTransaction.mockResolvedValueOnce(EMPTY_TXN);
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await assert.rejects(() => runHandler(ctx, { docId: "4131" }));
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 1);
  });

  it("stamps the reconciled snapshot before throwing (failed row keeps detail data)", async () => {
    mocks.runUcpathTransaction.mockResolvedValueOnce(EMPTY_TXN);
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await assert.rejects(() => runHandler(ctx, { docId: "4131" }));
    // Reconciled separation date (= last day worked, no leave), not Kuali's.
    assert.equal(probe.data.separationDate, "01/15/2026");
    assert.equal(probe.data.transactionNumber, "");
  });

  it("does NOT throw when a transaction number IS present (happy path)", async () => {
    // Default mock returns T999 — runHandler should resolve normally.
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
  });
});

describe("separations handler — identity-check (conditional, Job-Summary-gated)", () => {
  // The Job Summary name now comes from the inline getJobSummaryIdentity fetch
  // (before identity-check), NOT from kronos-search. A test forces a name that
  // does NOT match the Kuali fixture ("Test Employee") via mockResolvedValueOnce
  // so the handler RUNS identity-check and delegates to person-lookup.

  it("SKIPS identity-check (no person-lookup) when the Job Summary name matches", async () => {
    // Default getJobSummaryIdentity: found + name "Test Employee" matches Kuali.
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.ok(probe.skipped.includes("identity-check"), "identity-check skipped on a clean name match");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 1, "proceeds to submit with the trusted EID");
  });

  it("fails the run when person-lookup cannot verify a mismatched EID (never reaches the UCPath submit)", async () => {
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_NAME_MISMATCH);
    const { ctx } = makeFakeCtx({ docId: "4131" }, { delegateResult: { status: "failed" } });
    await assert.rejects(
      () => runHandler(ctx, { docId: "4131" }),
      /Could not verify the EID/,
    );
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0, "no submit when the EID is unverified");
  });

  it("PAUSES for EID approval on a Job Summary name mismatch with a different resolved EID (no override, no submit)", async () => {
    // The wrong-person bug: the Kuali EID resolves in UCPath to a DIFFERENT name,
    // and a name search resolves a DIFFERENT valid EID. We must NOT silently take
    // the name-derived EID and submit — pause for operator approval instead.
    mocks.getJobSummaryIdentity.mockResolvedValueOnce({
      found: true,
      name: "Santos Hernandez",
      data: { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), deptId: "000412", departmentDescription: "HOUSING/DINING/HOSPITALITY", jobCode: "004920", jobDescription: "STDT 3" },
    });
    const { ctx, probe } = makeFakeCtx(
      { docId: "4131" },
      { delegateResult: { status: "done", data: { emplId: "10401814", name: "Jose Hernandez", department: "HOUSING/DINING/HOSPITALITY", payrollTitle: "BLDG MAINT WORKER SR" } } },
    );

    await runHandler(ctx, { docId: "4131" });

    // No silent override + no termination.
    assert.equal(probe.data.eid, undefined, "EID NOT overridden in ctx.data");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0, "no UCPath submit — paused");
    // Pause state stamped for the review card.
    assert.equal(probe.data.eidApproval, "pending", "row marked awaiting EID approval");
    assert.equal(probe.data.status, "Awaiting EID Approval");
    assert.equal(probe.data.originalEid, KUALI_FIXTURE.eid, "original (Kuali) EID stamped");
    assert.equal(probe.data.originalEidName, "Santos Hernandez", "original EID's UCPath name stamped");
    assert.equal(probe.data.proposedEid, "10401814", "name-resolved EID stamped as proposed (not applied)");
    assert.equal(probe.data.proposedEidName, "Jose Hernandez", "proposed person's name stamped");
    assert.equal(probe.data.proposedEidPayrollTitle, "BLDG MAINT WORKER SR", "proposed person's payroll title stamped");
    // Every downstream step skipped; only the primary Job Summary fetch ran (no re-fetch).
    for (const step of ["transaction-check", "ucpath-job-summary", "kronos-search", "ucpath-transaction", "kuali-finalization"]) {
      assert.ok(probe.skipped.includes(step), `${step} skipped on pause`);
    }
    assert.equal(mocks.getJobSummaryIdentity.mock.calls.length, 1, "primary Job Summary fetch only; no re-fetch on pause");
  });

  it("EID-approval re-run: forces the operator-approved EID, skips the gate, and submits", async () => {
    // The approve action re-enqueues with prefilledData.eidApproved set. The
    // handler must force that EID over extraction and NOT re-pause — even though
    // the Job Summary name still mismatches (the "Keep original" choice).
    mocks.getJobSummaryIdentity.mockResolvedValueOnce({
      found: true, name: "Santos Hernandez",
      data: { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), deptId: "000412", departmentDescription: "HOUSING/DINING/HOSPITALITY", jobCode: "004920", jobDescription: "STDT 3" },
    });
    const delegateSpy = vi.fn();
    const { ctx, probe } = makeFakeCtx({ docId: "4313", eidApproved: "10833507" });
    (ctx as { delegateTo: unknown }).delegateTo = async (...args: unknown[]) => {
      delegateSpy(...args);
      return { workflow: "person-lookup", runId: "stub", itemId: "stub", status: "done" as const };
    };

    await runHandler(ctx, { docId: "4313" });

    assert.equal(probe.data.eid, "10833507", "operator-approved EID forced over extraction");
    assert.equal(delegateSpy.mock.calls.length, 0, "no person-lookup delegation on an approved re-run");
    assert.ok(probe.skipped.includes("identity-check"), "identity-check gate skipped (already approved)");
    assert.notEqual(probe.data.eidApproval, "pending", "does NOT re-pause");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 1, "proceeds to submit with the approved EID");
    assert.equal(mocks.getJobSummaryIdentity.mock.calls[0][1], "10833507", "Job Summary fetched with the approved EID");
  });

  it("verifies the saved receipt while retaining the explicit identity skip", async () => {
    mocks.runTransactionCheck.mockResolvedValue({ status: "pending-reused", transactionNumber: "T123" });
    const { ctx, probe } = makeFakeCtx({
      docId: "4131",
      name: "Test Employee",
      eid: "10772489",
      rawTerminationType: "Resign",
      separationDate: "01/16/2026",
      lastDayWorked: "01/15/2026",
      transactionNumber: "T123",
    });
    await runHandler(ctx, { docId: "4131" });
    assert.ok(probe.skipped.includes("identity-check"), "identity-check skipped");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0, "txn prefilled — no re-submit");
  });
});

describe("separations handler — identity-check (similar name → correct in place)", () => {
  // Kuali name is a close spelling variant of the Job Summary name — the EID is
  // trusted and the Kuali name is corrected in place (no person-lookup, no EID
  // change, no re-fetch). The Jaden/Jayden regression. The Job Summary name
  // comes from the inline getJobSummaryIdentity fetch (JS_SIMILAR).
  const KUALI_MISSPELLED = { ...KUALI_FIXTURE, employeeName: "Balmaceda, Jaden" };

  it("LIVE: corrects the Kuali name, keeps the EID, never delegates, and submits", async () => {
    mocks.runKualiExtract.mockResolvedValueOnce(KUALI_MISSPELLED);
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_SIMILAR);
    const delegateSpy = vi.fn();
    const { ctx, probe } = makeFakeCtx({ docId: "4126" });
    (ctx as { delegateTo: unknown }).delegateTo = async (...args: unknown[]) => {
      delegateSpy(...args);
      return { workflow: "person-lookup", runId: "stub", itemId: "stub", status: "done" as const };
    };

    await runHandler(ctx, { docId: "4126" });

    assert.equal(probe.skipped.includes("identity-check"), false, "identity-check RAN (not skipped)");
    assert.equal(delegateSpy.mock.calls.length, 0, "no person-lookup delegation on a close variant");
    assert.equal(mocks.updateEmployeeName.mock.calls.length, 1, "Kuali name written once");
    assert.equal(mocks.updateEmployeeName.mock.calls[0][1], "Balmaceda, Jayden", "corrected spelling, Kuali format preserved");
    assert.equal(probe.data.name, "Balmaceda, Jayden", "corrected name persisted to ctx.data");
    assert.equal(probe.data.eid, undefined, "EID never changed via ctx.data (trusted as-is)");
    // Only the primary identity-gate fetch — no re-fetch, since the EID is unchanged.
    assert.equal(mocks.getJobSummaryIdentity.mock.calls.length, 1, "primary fetch only; no re-fetch (EID unchanged)");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 1, "proceeds to submit with the trusted EID");
  });

  it("DRY-RUN: still corrects the name on the unsubmitted Kuali draft (like the timekeeper fill)", async () => {
    mocks.runKualiExtract.mockResolvedValueOnce(KUALI_MISSPELLED);
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_SIMILAR);
    const { ctx, probe } = makeFakeCtx({ docId: "4126", dryRun: true });

    await runHandler(ctx, { docId: "4126", dryRun: true });

    assert.equal(mocks.updateEmployeeName.mock.calls.length, 1, "name written to the unsubmitted draft");
    assert.equal(mocks.updateEmployeeName.mock.calls[0][1], "Balmaceda, Jayden");
    assert.equal(probe.data.name, "Balmaceda, Jayden", "corrected name recorded in ctx.data");
    // The doc is still never finalized — the dry-run terminal skips kuali-finalization.
    assert.ok(probe.skipped.includes("kuali-finalization"));
    assert.equal(probe.data.status, "Dry Run Complete");
  });
});

describe("separations handler — transaction-check (existing-termination branch)", () => {
  it("runs transaction-check with the verified EID (after identity-check)", async () => {
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runTransactionCheck.mock.calls.length, 1, "transaction-check ran once");
    assert.equal(
      mocks.runTransactionCheck.mock.calls[0][1], KUALI_FIXTURE.eid,
      "searched SS Smart HR with the (verified) Kuali EID",
    );
  });

  it("passes dryRun + the Kuali separation date through to transaction-check", async () => {
    // The separation date lets transaction-check verify an existing TER's effdt
    // is close to THIS separation (vs a prior termination for a different job);
    // the delete is guarded behind dryRun inside the step.
    const { ctx } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.deepEqual(mocks.runTransactionCheck.mock.calls[0][2], {
      dryRun: true,
      separationDate: KUALI_FIXTURE.separationDate,
      effectiveDate: "01/16/2026",
      expectedComments: "Termination eff 01/16/2026. Last Day Worked 01/15/2026. Kuali form #4131.",
      job: { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), jobCode: "004920" },
    });
  });

  it("creates a new transaction when there is no existing TER (status none)", async () => {
    // Default mock returns { status: "none" } → normal flow.
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 1, "creates the transaction normally");
    assert.equal(probe.skipped.includes("ucpath-transaction"), false, "ucpath-transaction NOT skipped");
  });

  it("proceeds to create a fresh transaction after a pending one is deleted", async () => {
    mocks.runTransactionCheck.mockResolvedValueOnce({ status: "pending-deleted", transactionId: "T002168945" });
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 1, "creates a fresh transaction after the delete");
  });

  it("reuses an APPROVED duplicate: skips ucpath-transaction, files the duplicate-termination comment", async () => {
    mocks.runTransactionCheck.mockResolvedValueOnce({ status: "approved", transactionNumber: "T002168945" });
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.ok(probe.skipped.includes("ucpath-transaction"), "ucpath-transaction skipped on an approved dup");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0, "no UCPath create on an approved dup");
    assert.equal(probe.data.transactionNumber, "T002168945", "reused the approved transaction number");
    const comments = probe.data.comments as string;
    assert.ok(comments.includes("Duplicate termination"), "duplicate-termination comment queued");
    assert.ok(comments.includes("Re Kuali Form #4131"), "comment names the Kuali form");
    assert.ok(comments.includes("EE termination approved on UCPath"), "comment notes UCPath approval");
    // Reusing the approved txn # means the run does NOT fail on an empty number.
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 1, "still finalizes Kuali with the reused number");
  });

  it("previews the approved duplicate transaction number in dry-run (no writes)", async () => {
    mocks.runTransactionCheck.mockResolvedValueOnce({ status: "approved", transactionNumber: "T002168945" });
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.status, "Dry Run Complete");
    assert.equal(probe.data.transactionNumber, "T002168945", "dry-run preview shows the reused txn #");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0, "dry-run finalizes nothing");
  });

  it("checks the job and receipt on the txn-prefilled resume path", async () => {
    mocks.runTransactionCheck.mockResolvedValue({ status: "pending-reused", transactionNumber: "T123" });
    const { ctx, probe } = makeFakeCtx({
      docId: "4131",
      name: "Test Employee",
      eid: "10772489",
      rawTerminationType: "Resign",
      separationDate: "01/16/2026",
      lastDayWorked: "01/15/2026",
      transactionNumber: "T123",
    });
    await runHandler(ctx, { docId: "4131" });
    assert.ok(!probe.skipped.includes("transaction-check"));
    assert.equal(mocks.runTransactionCheck.mock.calls.length, 1);
    assert.equal(mocks.getJobSummaryIdentity.mock.calls.length, 1);
  });
});

describe("separations handler — department gate (skip Kronos for non-HDH)", () => {
  // Only Housing/Dining/Hospitality (HDH) employees are timekept in New Kronos.
  // Once the Workforce Job Summary (getJobSummaryIdentity, inline before
  // identity-check) resolves the department, a NON-HDH department skips
  // kronos-search and the dates fall back to the Kuali form. ucpath-job-summary
  // (the Kuali dept/payroll fill) now runs BEFORE kronos-search so its
  // department can gate the timecard read. The FIRST getJobSummaryIdentity call
  // is overridden per-test (name still "Test Employee" so identity-check skips
  // and the focus stays on the department gate).
  const JS_FOUND = (departmentDescription: string) => ({
    found: true,
    name: "Test Employee",
    data: { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), deptId: "000123", departmentDescription, jobCode: "001234", jobDescription: "Analyst" },
  });

  it("SKIPS kronos-search for Never Started Employment even when the department is HDH", async () => {
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("Housing/Dining/Hospitality"));
    mocks.runKualiExtract.mockResolvedValueOnce({ ...KUALI_FIXTURE, terminationType: "Never Started Employment" });
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.ok(probe.skipped.includes("kronos-search"));
    assert.equal(mocks.runKronosSearch.mock.calls.length, 0);
    assert.equal(probe.data.lastDayWorked, KUALI_FIXTURE.lastDayWorked);
    assert.equal(probe.data.separationDate, KUALI_FIXTURE.separationDate);
  });

  it("SKIPS kronos-search for a non-HDH department (not timekept in New Kronos)", async () => {
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("Qualcomm Institute"));
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.ok(probe.skipped.includes("kronos-search"), "kronos-search skipped for a non-HDH dept");
    assert.equal(mocks.runKronosSearch.mock.calls.length, 0, "New Kronos timecard search never ran");
    // Dates fall back to the Kuali form (no timecard) — LDW = Kuali LDW.
    assert.equal(probe.data.lastDayWorked, KUALI_FIXTURE.lastDayWorked);
    // The department is STILL filled into Kuali for non-HDH (only the timecard
    // read is skipped) — ucpath-job-summary ran on this live path.
    assert.equal(mocks.runUcpathJobSummary.mock.calls.length, 1, "department still filled for non-HDH");
    // The run still completes (UCPath submit + finalization on the live path).
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 1);
  });

  it("keeps the Kuali Separation Date (no change, no write-back, no 'per Kronos' comment) when kronos is skipped for non-HDH", async () => {
    // Bookstore "Nakagawa, Matthew K" symptom: non-HDH, Kronos never read, but
    // the date model used to re-derive the separation date from the LDW — so a
    // Kuali sep (01/16) ≠ LDW (01/15) produced a bogus "Updated Separation Date
    // 06/15 → 06/14 per Kronos timesheet" comment. With no timecard read, keep
    // Kuali's separation date verbatim: no change, no write-back, no comment.
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("Qualcomm Institute"));
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.ok(probe.skipped.includes("kronos-search"), "kronos-search skipped for non-HDH");
    assert.equal(probe.data.separationDate, KUALI_FIXTURE.separationDate, "Kuali separation date kept as-is");
    assert.equal(mocks.updateSeparationDate.mock.calls.length, 0, "no separation-date write-back when Kronos was skipped");
    // The finalization step receives separationDateChanged=false → it builds no
    // separation-date-change comment.
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 1);
    assert.equal(
      mocks.runKualiFinalize.mock.calls[0][1].separationDateChanged,
      false,
      "no separation-date-change comment is generated on the non-HDH skip path",
    );
  });

  it("RUNS kronos-search for an HDH department", async () => {
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("Housing/Dining/Hospitality"));
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(probe.skipped.includes("kronos-search"), false, "kronos-search ran for an HDH dept");
    assert.equal(mocks.runKronosSearch.mock.calls.length, 1, "New Kronos timecard search ran");
  });

  it("matches HDH case-insensitively on a department-description keyword (On Campus Housing)", async () => {
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("ON CAMPUS HOUSING"));
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runKronosSearch.mock.calls.length, 1, "the 'housing' keyword counts as HDH → kronos runs");
  });

  it("RUNS kronos-search when the department is unknown (fail-safe — empty Job Summary dept)", async () => {
    // Default getJobSummaryIdentity returns an EMPTY department, so we cannot
    // positively classify it as non-HDH → we still run kronos. Skipping an
    // actual HDH employee's timecard on a missing dept read would silently
    // produce wrong dates.
    const { ctx, probe } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(probe.skipped.includes("kronos-search"), false, "kronos-search ran for an unknown dept");
    assert.equal(mocks.runKronosSearch.mock.calls.length, 1);
  });

  it("runs ucpath-job-summary BEFORE kronos-search (the department gates the timecard read)", async () => {
    // HDH so kronos-search also runs — then their invocation order can be compared.
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("Housing/Dining/Hospitality"));
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    assert.equal(mocks.runUcpathJobSummary.mock.calls.length, 1);
    assert.equal(mocks.runKronosSearch.mock.calls.length, 1);
    assert.ok(
      mocks.runUcpathJobSummary.mock.invocationCallOrder[0] <
        mocks.runKronosSearch.mock.invocationCallOrder[0],
      "the Kuali dept fill ran before the New Kronos timecard read",
    );
  });

  it("does NOT fill the Kuali department in dry-run, even with HDH data (read path still runs kronos)", async () => {
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("Housing/Dining/Hospitality"));
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(mocks.runUcpathJobSummary.mock.calls.length, 0, "no Kuali dept fill on the dry-run path");
    assert.ok(probe.skipped.includes("ucpath-job-summary"), "ucpath-job-summary skipped in dry-run");
    // The department gate read the dept regardless, and the HDH timecard read is
    // part of the dry-run READ path.
    assert.equal(mocks.runKronosSearch.mock.calls.length, 1, "HDH timecard read still runs in dry-run");
    assert.equal(probe.data.status, "Dry Run Complete");
  });

  it("fills the Kuali timekeeper name on the non-HDH kronos-skip path", async () => {
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("Qualcomm Institute"));
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await runHandler(ctx, { docId: "4131" });
    // kronos-search is skipped for non-HDH, so the handler fills the timekeeper
    // name inline via fillTimekeeperTasks (not through the parallel step).
    assert.equal(mocks.runKronosSearch.mock.calls.length, 0, "kronos-search skipped for non-HDH");
    assert.equal(mocks.fillTimekeeperTasks.mock.calls.length, 1, "timekeeper name filled on the skip path");
    assert.equal(mocks.fillTimekeeperTasks.mock.calls[0][1], "Test Timekeeper");
  });

  it("FAILS LOUD when the timekeeper-name fill fails on the non-HDH kronos-skip path (no silent pass)", async () => {
    // Regression: the skip-path timekeeper fill failure used to be swallowed
    // with a log.warn, leaving the required Kuali Timekeeper Name field blank on
    // a form that would then be finalized. It must abort the run instead — there
    // is no fallback for this field (root CLAUDE.md "Fail loud").
    mocks.getJobSummaryIdentity.mockResolvedValueOnce(JS_FOUND("Qualcomm Institute"));
    mocks.fillTimekeeperTasks.mockRejectedValueOnce(new Error("kuali timekeeper textbox timeout"));
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await assert.rejects(
      runHandler(ctx, { docId: "4131" }),
      /kuali timekeeper textbox timeout/,
      "a failed timekeeper fill on the skip path aborts the run",
    );
    // Downstream mutations must NOT have run (the fill throw halts the handler
    // before the UCPath transaction + Kuali finalization).
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0, "UCPath transaction not reached after a failed timekeeper fill");
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0, "Kuali finalization not reached after a failed timekeeper fill");
  });
});

describe("INPUT_RUN_REGISTRY dry-run exposure", () => {
  it("enables the dry-run toggle for separations", () => {
    assert.equal(INPUT_RUN_REGISTRY.separations.supportsDryRun, true);
  });

  it("keeps the dry-run toggle enabled for onboarding (existing guarded workflow)", () => {
    assert.equal(INPUT_RUN_REGISTRY.onboarding.supportsDryRun, true);
  });

  it("does NOT enable a dry-run toggle for a workflow with no guard (person-lookup)", () => {
    // A toggle on a workflow whose handler has no dry-run guard would mislead
    // operators into thinking a real run is safe. Only guarded workflows opt in.
    assert.notEqual(INPUT_RUN_REGISTRY["person-lookup"].supportsDryRun, true);
  });
});

// ─── Run mode "Skip UCPath transaction" (preset `skip-ucpath-transaction`) ───
// Re-runs the Kuali side (extract → Job Summary → Kronos → finalization) with
// Read-only Smart HR verification, preserving only a matching transaction number.
describe("separations handler — run mode 'Skip UCPath transaction'", () => {
  const SKIP = ["transaction-check", "ucpath-transaction"] as const;

  it("declares the preset with exactly the two transaction steps", async () => {
    const { separationsWorkflow } = await import("../../../../src/workflows/separations/workflow.js");
    const preset = separationsWorkflow.config.presets?.find((p) => p.id === "skip-ucpath-transaction");
    assert.ok(preset, "preset skip-ucpath-transaction must be declared");
    assert.deepEqual([...preset.skipSteps].sort(), [...SKIP].sort());
  });

  it("verifies the form receipt and skips creation", async () => {
    mocks.runTransactionCheck.mockResolvedValue({ status: "pending-reused", transactionNumber: "T002216868" });
    mocks.readTransactionNumber.mockResolvedValue("T002216868");
    const { ctx, probe } = makeFakeCtx({ docId: "4540" }, { skipSteps: SKIP });
    await runHandler(ctx, { docId: "4540" });
    assert.equal(mocks.runTransactionCheck.mock.calls.length, 1, "read-only receipt verification still required");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0, "no Smart HR submit");
    assert.ok(!probe.skipped.includes("transaction-check"));
    assert.ok(probe.skipped.includes("ucpath-transaction"));
    assert.equal(probe.data.transactionNumber, "T002216868");
    const finalizeArgs = mocks.runKualiFinalize.mock.calls[0][1] as { transactionNumber: string };
    assert.equal(finalizeArgs.transactionNumber, "T002216868", "finalization re-verifies against the PRESERVED number");
  });

  it("still runs the Job Summary identity gate + Kuali dept/payroll fill", async () => {
    mocks.runTransactionCheck.mockResolvedValue({ status: "pending-reused", transactionNumber: "T002216868" });
    mocks.readTransactionNumber.mockResolvedValue("T002216868");
    mocks.getJobSummaryIdentity.mockResolvedValue({
      found: true,
      name: "Test Employee",
      data: { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), deptId: "000412", departmentDescription: "HOUSING/DINING/HOSPITALITY", jobCode: "004920", jobDescription: "STDT 3" },
    });
    const { ctx, probe } = makeFakeCtx({ docId: "4540" }, { skipSteps: SKIP });
    await runHandler(ctx, { docId: "4540" });
    assert.ok(mocks.getJobSummaryIdentity.mock.calls.length >= 1, "Job Summary fetched");
    assert.equal(mocks.runUcpathJobSummary.mock.calls.length, 1, "Kuali dept/payroll re-filled");
    assert.equal(probe.data.jobCode, "004920");
    assert.equal(probe.data.jobDescription, "STDT 3");
    assert.ok(!probe.skipped.includes("ucpath-job-summary"));
  });

  it("FAILS LOUD when the Kuali form has no Transaction # and none was prefilled (nothing to preserve)", async () => {
    mocks.readTransactionNumber.mockResolvedValue("");
    const { ctx } = makeFakeCtx({ docId: "4540" }, { skipSteps: SKIP });
    await assert.rejects(
      () => runHandler(ctx, { docId: "4540" }),
      /Skip UCPath transaction.*NO Transaction Number/,
    );
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0, "must not finalize (would blank the txn field)");
  });

  it("uses the prefilled number only after matching the live receipt", async () => {
    mocks.runTransactionCheck.mockResolvedValue({ status: "pending-reused", transactionNumber: "T-PREFILLED" });
    mocks.readTransactionNumber.mockResolvedValue("T-FORM");
    const { ctx, probe } = makeFakeCtx(
      { docId: "4540", transactionNumber: "T-PREFILLED", name: "Test Employee", eid: "10772489",
        separationDate: "01/16/2026", lastDayWorked: "01/15/2026" },
      { skipSteps: SKIP },
    );
    await runHandler(ctx, { docId: "4540" });
    assert.equal(probe.data.transactionNumber, "T-PREFILLED");
    assert.equal(mocks.readTransactionNumber.mock.calls.length, 0);
  });
});


describe("job identity and Task 1 safety", () => {
  it("stops before any lookup or write when the current action is Task 2", async () => {
    mocks.runKualiExtract.mockResolvedValue({ ...KUALI_FIXTURE, currentTask: 2, completedTask1Transaction: "T002226497" });
    const { ctx, probe } = makeFakeCtx({ docId: "4589" });
    await runHandler(ctx, { docId: "4589" });
    assert.equal(probe.data.transactionNumber, "T002226497");
    assert.equal(mocks.getJobSummaryIdentity.mock.calls.length, 0);
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0);
    assert.equal(mocks.fillTimekeeperTasks.mock.calls.length, 0);
  });
  it("does not use Kuali job comments to constrain Workforce resolution", async () => {
    mocks.runKualiExtract.mockResolvedValue({ ...KUALI_FIXTURE, currentTask: 1, jobCodeHint: "004920", additionalComments: "Academic year position - STDT 3" });
    const { ctx } = makeFakeCtx({ docId: "4605" });
    await runHandler(ctx, { docId: "4605" });
    const lookupOptions = mocks.getJobSummaryIdentity.mock.calls[0][2] as { jobCode?: string; resolveJob: boolean };
    assert.equal(lookupOptions.jobCode, undefined);
    assert.equal(lookupOptions.resolveJob, true);
    assert.deepEqual(mocks.runUcpathTransaction.mock.calls[0][8], { emplRecord: "0", positionNumber: privateValue("id:4dce293f69e3e795"), jobCode: "004920" });
    assert.equal(
      mocks.runUcpathTransaction.mock.calls[0][4],
      "Termination eff 01/16/2026. Last Day Worked 01/15/2026. Kuali form #4605.",
    );
  });
  it("fails before submission when the resolved job has no record or position", async () => {
    mocks.getJobSummaryIdentity.mockResolvedValue({ found: true, name: "Test Employee", data: { jobCode: "004920" } });
    const { ctx } = makeFakeCtx({ docId: "4605" });
    await assert.rejects(runHandler(ctx, { docId: "4605" }), /Missing employment record/);
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
  });
  it("terminates the only Workforce job when the Kuali title is not that job", async () => {
    mocks.runKualiExtract.mockResolvedValue({ ...KUALI_FIXTURE, jobCodeHint: "004920" });
    mocks.getJobSummaryIdentity.mockResolvedValue({
      found: true,
      name: "Test Employee",
      data: {
        emplRecord: "0", positionNumber: "29000001", deptId: "000412",
        departmentDescription: "HOUSING/DINING/HOSPITALITY", jobCode: "004921", jobDescription: "STDT 2",
      },
    });
    mocks.readJobMatchingKualiTitle.mockResolvedValue({
      emplRecord: "0", positionNumber: "29000001", jobCode: "004921", jobDescription: "STDT 2",
      deptId: "000412", departmentDescription: "HOUSING/DINING/HOSPITALITY",
    });
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.jobCode, "004921");
    assert.equal(probe.data.emplRecord, "0");
    assert.equal(probe.data.positionNumber, "29000001");
  });
});


describe("receipt verification regressions", () => {
  it("rejects a copied transaction number when this job has no matching receipt", async () => {
    const { ctx } = makeFakeCtx({ transactionNumber: "T-OTHER-JOB" });
    await assert.rejects(() => runHandler(ctx, { docId: "4605" }), /cannot reuse.*T-OTHER-JOB/i);
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0);
  });
  it("passes canonical comments into the receipt check", async () => {
    const { ctx } = makeFakeCtx({});
    await runHandler(ctx, { docId: "4605", dryRun: true });
    const options = mocks.runTransactionCheck.mock.calls[0][2] as { expectedComments: string };
    assert.equal(options.expectedComments,
      "Termination eff 01/16/2026. Last Day Worked 01/15/2026. Kuali form #4605.");
  });
  it("holds future leave found during timecard reconciliation", async () => {
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    const future = `${String(tomorrow.getMonth()+1).padStart(2,"0")}/${String(tomorrow.getDate()).padStart(2,"0")}/${tomorrow.getFullYear()}`;
    mocks.runKronosSearch.mockResolvedValue({ ...KRONOS_NOT_FOUND, newK: {
      status: "fulfilled", value: { found: true, lastPunchDate: "01/15/2026", sickDates: [future], holidayDates: [] },
    }});
    const { ctx } = makeFakeCtx({});
    await assert.rejects(() => runHandler(ctx, { docId: "4605" }), /Separation Date cannot be in the future/);
    assert.equal(mocks.runTransactionCheck.mock.calls.length, 0);
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0);
  });
});


describe("Kuali student title selects the Workforce job", () => {
  it("switches to the Person Org record for the Kuali title when Job Summary opened a different job", async () => {
    mocks.runKualiExtract.mockResolvedValue({ ...KUALI_FIXTURE, jobCodeHint: "004920" });
    mocks.getJobSummaryIdentity.mockResolvedValue({
      found: true,
      name: "Test Employee",
      data: {
        emplRecord: "0", positionNumber: "29000001", deptId: "000412",
        departmentDescription: "HOUSING/DINING/HOSPITALITY", jobCode: "004921", jobDescription: "STDT 2",
      },
    });
    mocks.readJobMatchingKualiTitle.mockResolvedValue({
      emplRecord: "2", positionNumber: "29000002", jobCode: "004920", jobDescription: "STDT 3",
      deptId: "000412", departmentDescription: "HOUSING/DINING/HOSPITALITY",
    });
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(probe.data.jobCode, "004920");
    assert.equal(probe.data.emplRecord, "2");
    assert.equal(probe.data.positionNumber, "29000002");
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
  });
  it("fails before Kronos or submission when no Workforce job matches the Kuali title", async () => {
    mocks.runKualiExtract.mockResolvedValue({ ...KUALI_FIXTURE, jobCodeHint: "004920" });
    mocks.getJobSummaryIdentity.mockResolvedValue({
      found: true,
      name: "Test Employee",
      data: {
        emplRecord: "0", positionNumber: "29000001", deptId: "000412",
        departmentDescription: "HOUSING/DINING/HOSPITALITY", jobCode: "004921", jobDescription: "STDT 2",
      },
    });
    mocks.readJobMatchingKualiTitle.mockRejectedValue(new Error(
      "EID 19000003: Kuali form asks for job 004920, but Workforce has record 0 Active 004921 STDT 2. This run will not terminate or mark as duplicate a different job.",
    ));
    const { ctx } = makeFakeCtx({ docId: "4131" });
    await assert.rejects(runHandler(ctx, { docId: "4131" }), /will not terminate or mark as duplicate/);
    assert.equal(mocks.runKronosSearch.mock.calls.length, 0);
    assert.equal(mocks.runUcpathTransaction.mock.calls.length, 0);
    assert.equal(mocks.runKualiFinalize.mock.calls.length, 0);
  });
});

describe("separations Kronos search window", () => {
  it("searches from the 1st of the month before the Kuali separation date through today", async () => {
    const { ctx, probe } = makeFakeCtx({ docId: "4131", dryRun: true });
    await runHandler(ctx, { docId: "4131", dryRun: true });
    assert.equal(mocks.readSeparationHireDate.mock.calls.length, 0);
    assert.equal(mocks.runKronosSearch.mock.calls[0][2], "12/01/2025");
    const now = new Date();
    const today = `${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")}/${now.getFullYear()}`;
    assert.equal(mocks.runKronosSearch.mock.calls[0][3], today);
    assert.equal(probe.data.kronosStartDate, "12/01/2025");
    assert.equal(probe.data.kronosEndDate, today);
  });
});

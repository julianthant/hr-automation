import { test, describe } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runOneItem } from "@hr-automation/runtime/kernel/workflow";
import { Session } from "@hr-automation/browser/session";
import { readEntries, dateLocal, rowFilePath } from "@hr-automation/tracker/jsonl";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl-io";
import { closeStateDbForTests } from "@hr-automation/tracker/state/db";
import { oathUploadHandler, oathUploadSteps } from "@hr-automation/workflows/oath-upload/handler";
import { OathUploadInputSchema } from "@hr-automation/workflows/oath-upload/schema";

function makeSession() {
  const fakePage = {} as never;
  const fakeBrowsers = new Map([
    ["servicenow", { page: fakePage, browser: null, context: fakePage } as never],
  ]);
  const session = Session.forTesting({
    systems: [{ id: "servicenow", login: async () => {} }],
    browsers: fakeBrowsers,
    readyPromises: new Map([["servicenow", Promise.resolve()]]),
  });
  (session as unknown as { captureAll: () => Promise<unknown[]> }).captureAll = async () => [];
  return session;
}

function makeTestWorkflow(trackerDir: string) {
  return defineWorkflow({
    name: "oath-upload-ext-test",
    label: "Oath Upload Extended Test",
    archetype: "single",
    systems: [{ id: "servicenow", login: async () => {} }],
    authSteps: false,
    steps: oathUploadSteps,
    schema: OathUploadInputSchema,
    getName: (d) => d.pdfOriginalName ?? "",
    getId: (d) => d.sessionId ?? "",
    handler: async (ctx, input) => {
      await oathUploadHandler(ctx, input, {
        trackerDir,
        _resolvePdfOverride: (inp) => ({
          pdfPath: inp.pdfPath ?? "/tmp/test.pdf",
          pdfHash: inp.pdfHash ?? "a".repeat(64),
        }),
        _watchChildRunsOverride: async (opts) =>
          opts.expectedItemIds.map((itemId) => ({
            workflow: "oath-signature",
            itemId,
            runId: `${itemId}-run`,
            status: "done" as const,
          })),
        _loginOverride: async () => true,
        _gotoOverride: async () => {},
        _verifyOverride: async () => {},
        _fillFormOverride: async () => {},
        _submitOverride: async () => "HRC0099999",
      });
    },
  });
}

describe("oath-upload: upload-only mode (ctx.skipStep('wait-signatures'))", () => {
  test("skips wait-signatures step and emits skipped row, then completes full upload", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "oath-upload-only-"));
    t.onTestFinished(() => {
      closeStateDbForTests(dir);
      rmSync(dir, { recursive: true, force: true });
    });

    const wf = makeTestWorkflow(dir);
    const session = makeSession();

    const result = await runOneItem({
      wf,
      session,
      item: {
        pdfPath: "/tmp/upload-only.pdf",
        pdfOriginalName: "upload-only.pdf",
        sessionId: "upload-only-session-1",
        pdfHash: "b".repeat(64),
        mode: "upload-only" as const,
      },
      itemId: "upload-only-session-1",
      runId: "upload-only-run-1",
      trackerDir: dir,
      callerPreEmits: false,
    });

    assert.ok(result.ok, `upload-only run should succeed; got: ${JSON.stringify(result)}`);

    const rows = readEntries("oath-upload-ext-test", dir);

    const doneRow = rows.findLast((r) => r.status === "done");
    assert.ok(doneRow, "must have a done row");
    assert.equal(
      doneRow.data?.ticketNumber,
      "HRC0099999",
      "done row must carry the ticket number from the stub",
    );
    assert.equal(
      doneRow.data?.archetype,
      "single",
      "archetype must be single",
    );

    const skippedWaitRow = rows.find(
      (r) => r.status === "skipped" && r.step === "wait-signatures",
    );
    assert.ok(
      skippedWaitRow,
      `expected a skipped row with step=wait-signatures; rows: ${JSON.stringify(
        rows.map((r) => ({ status: r.status, step: r.step })),
      )}`,
    );

    const submitRunningRow = rows.find(
      (r) => r.status === "running" && r.step === "submit",
    );
    assert.ok(
      submitRunningRow,
      "submit step must have run (upload-only only skips wait-signatures, not the upload itself)",
    );

    const waitRunningRow = rows.find(
      (r) => r.status === "running" && r.step === "wait-signatures",
    );
    assert.equal(
      waitRunningRow,
      undefined,
      "wait-signatures must NOT have a running row — it was skipped",
    );
  });
});

describe("oath-upload: idempotency — prior ticket reused, submit not re-done", () => {
  test("detects prior ticket via JSONL scan and skips submit, reusing existing ticket", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "oath-upload-idem-"));
    t.onTestFinished(() => {
      closeStateDbForTests(dir);
      rmSync(dir, { recursive: true, force: true });
    });

    const sessionId = "idem-session-1";
    const priorTicket = "HRC0011111";
    const pdfHash = "c".repeat(64);

    emitTrackerRow(
      {
        workflow: "oath-upload",
        timestamp: new Date().toISOString(),
        id: sessionId,
        runId: "prior-run-1",
        status: "done",
        data: {
          archetype: "single",
          sessionId,
          pdfHash,
          ticketNumber: priorTicket,
          uploadMode: "full",
        },
      },
      dir,
    );

    let submitCallCount = 0;
    const wfWithIdempotency = defineWorkflow({
      name: "oath-upload-ext-test",
      label: "Oath Upload Extended Test",
      archetype: "single",
      systems: [{ id: "servicenow", login: async () => {} }],
      authSteps: false,
      steps: oathUploadSteps,
      schema: OathUploadInputSchema,
      getName: (d) => d.pdfOriginalName ?? "",
      getId: (d) => d.sessionId ?? "",
      handler: async (ctx, input) => {
        await oathUploadHandler(ctx, input, {
          trackerDir: dir,
          _resolvePdfOverride: (inp) => ({
            pdfPath: inp.pdfPath ?? "/tmp/test.pdf",
            pdfHash: inp.pdfHash ?? pdfHash,
          }),
          _loginOverride: async () => true,
          _gotoOverride: async () => {},
          _verifyOverride: async () => {},
          _fillFormOverride: async () => {},
          _submitOverride: async () => {
            submitCallCount++;
            return "HRC0022222";
          },
        });
      },
    });

    const session = makeSession();
    const result = await runOneItem({
      wf: wfWithIdempotency,
      session,
      item: {
        pdfPath: "/tmp/idem.pdf",
        pdfOriginalName: "idem.pdf",
        sessionId,
        pdfHash,
        mode: "upload-only" as const,
      },
      itemId: sessionId,
      runId: "retry-run-2",
      trackerDir: dir,
      callerPreEmits: false,
    });

    assert.ok(result.ok, `idempotent run should succeed; got: ${JSON.stringify(result)}`);

    assert.equal(
      submitCallCount,
      0,
      "submit override must NOT be called when a prior ticket exists",
    );

    const rows = readEntries("oath-upload-ext-test", dir);
    const doneRow = rows.findLast((r) => r.status === "done");
    assert.ok(doneRow, "must have a done row for the retry run");
    assert.equal(
      doneRow.data?.ticketNumber,
      priorTicket,
      `done row must carry prior ticket ${priorTicket}, not a new submission`,
    );

    const skippedSteps = rows
      .filter((r) => r.status === "skipped")
      .map((r) => r.step);

    for (const step of ["servicenow-auth", "open-hr-form", "fill-form", "submit"]) {
      assert.ok(
        skippedSteps.includes(step),
        `step "${step}" must be skipped when prior ticket exists; skipped: ${JSON.stringify(skippedSteps)}`,
      );
    }
  });

  test("no prior ticket: all steps run normally and submit is called once", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "oath-upload-no-idem-"));
    t.onTestFinished(() => {
      closeStateDbForTests(dir);
      rmSync(dir, { recursive: true, force: true });
    });

    let submitCallCount = 0;
    const wf = defineWorkflow({
      name: "oath-upload-ext-test",
      label: "Oath Upload Extended Test",
      archetype: "single",
      systems: [{ id: "servicenow", login: async () => {} }],
      authSteps: false,
      steps: oathUploadSteps,
      schema: OathUploadInputSchema,
      getName: (d) => d.pdfOriginalName ?? "",
      getId: (d) => d.sessionId ?? "",
      handler: async (ctx, input) => {
        await oathUploadHandler(ctx, input, {
          trackerDir: dir,
          _resolvePdfOverride: (inp) => ({
            pdfPath: inp.pdfPath ?? "/tmp/test.pdf",
            pdfHash: inp.pdfHash ?? "d".repeat(64),
          }),
          _loginOverride: async () => true,
          _gotoOverride: async () => {},
          _verifyOverride: async () => {},
          _fillFormOverride: async () => {},
          _submitOverride: async () => {
            submitCallCount++;
            return "HRC0033333";
          },
        });
      },
    });

    const session = makeSession();
    const result = await runOneItem({
      wf,
      session,
      item: {
        pdfPath: "/tmp/fresh.pdf",
        pdfOriginalName: "fresh.pdf",
        sessionId: "fresh-session-99",
        pdfHash: "d".repeat(64),
        mode: "upload-only" as const,
      },
      itemId: "fresh-session-99",
      runId: "fresh-run-1",
      trackerDir: dir,
      callerPreEmits: false,
    });

    assert.ok(result.ok, `fresh run should succeed; got: ${JSON.stringify(result)}`);
    assert.equal(submitCallCount, 1, "submit must be called exactly once when no prior ticket exists");

    const rows = readEntries("oath-upload-ext-test", dir);
    const doneRow = rows.findLast((r) => r.status === "done");
    assert.ok(doneRow, "done row must exist");
    assert.equal(
      doneRow.data?.ticketNumber,
      "HRC0033333",
      "done row must carry the newly submitted ticket",
    );
  });
});

test("oath-upload-ext-test: JSONL file is created under the temp dir", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "oath-upload-ext-path-"));
  t.onTestFinished(() => {
    closeStateDbForTests(dir);
    rmSync(dir, { recursive: true, force: true });
  });

  const wf = makeTestWorkflow(dir);
  const session = makeSession();

  await runOneItem({
    wf,
    session,
    item: {
      pdfPath: "/tmp/path-check.pdf",
      pdfOriginalName: "path-check.pdf",
      sessionId: "path-check-session",
      pdfHash: "e".repeat(64),
      mode: "upload-only" as const,
    },
    itemId: "path-check-session",
    runId: "path-check-run",
    trackerDir: dir,
    callerPreEmits: false,
  });

  const today = dateLocal();
  const expectedPath = rowFilePath("oath-upload-ext-test", today, dir);
  const { existsSync } = await import("node:fs");
  assert.ok(existsSync(expectedPath), `JSONL file must exist at ${expectedPath}`);
});

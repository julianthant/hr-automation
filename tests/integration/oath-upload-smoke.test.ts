import { parseTrackerRow } from "../_utils/observed-events.js";
import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runOneItem } from "@hr-automation/runtime/kernel/workflow";
import { Session } from "@hr-automation/browser/session";
import { dateLocal, rowFilePath } from "@hr-automation/tracker/jsonl";
import { oathUploadHandler, oathUploadSteps } from "@hr-automation/workflows/oath-upload/handler";
import { OathUploadInputSchema } from "@hr-automation/workflows/oath-upload/schema";

test(
  "oath-upload integration smoke — end-to-end workflow run via real kernel ctx",
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "oath-upload-smoke-"));
    t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

    const testWorkflow = defineWorkflow({
      name: "oath-upload-smoke-test",
      label: "Oath Upload Smoke",
      archetype: "single",
      systems: [
        {
          id: "servicenow",
          login: async () => {
          },
        },
      ],
      authSteps: false,
      steps: oathUploadSteps,
      schema: OathUploadInputSchema,
      getName: (d) => d.pdfOriginalName ?? "",
      getId: (d) => d.sessionId ?? "",
      handler: async (ctx, input) => {
        await oathUploadHandler(ctx, input, {
          trackerDir: dir,
          _resolvePdfOverride: (inp) => ({
            pdfPath: inp.pdfPath ?? "/tmp/smoke-test.pdf",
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
          _submitOverride: async () => "HRC0012345",
        });
      },
    });

    const fakePage = {} as never;
    const fakeBrowsers = new Map([
      [
        "servicenow",
        { page: fakePage, browser: null, context: fakePage } as never,
      ],
    ]);

    const session = Session.forTesting({
      systems: testWorkflow.config.systems,
      browsers: fakeBrowsers,
      readyPromises: new Map([["servicenow", Promise.resolve()]]),
    });
    (session as unknown as { captureAll: () => Promise<unknown[]> }).captureAll =
      async () => [];

    const runId = "oath-upload-smoke-run-1";
    const itemId = "smoke-session-1";

    const result = await runOneItem({
      wf: testWorkflow,
      session,
      item: {
        pdfPath: "/tmp/smoke-test.pdf",
        pdfOriginalName: "smoke-test.pdf",
        sessionId: itemId,
        pdfHash: "a".repeat(64),
        mode: "full" as const,
        signerItemIds: ["smoke-r0", "smoke-r1"],
      },
      itemId,
      runId,
      trackerDir: dir,
      callerPreEmits: false,
    });

    assert.ok(result.ok, `runOneItem should succeed; got: ${JSON.stringify(result)}`);

    const today = dateLocal();
    const jsonlPath = rowFilePath("oath-upload-smoke-test", today, dir);
    const rows = readFileSync(jsonlPath, "utf-8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(parseTrackerRow);

    const doneRow = rows.findLast(
      (r: { status: string }) => r.status === "done",
    );
    assert.ok(doneRow, `expected a done row in JSONL; rows: ${JSON.stringify(rows.map((r: { status: string; step?: string }) => ({ status: r.status, step: r.step })))}`);

    assert.equal(
      doneRow.data?.ticketNumber,
      "HRC0012345",
      "data.ticketNumber should match the stub return value",
    );

    assert.equal(
      doneRow.data?.archetype,
      "single",
      "root oath-upload row should be stamped single",
    );

    const submitRunningRow = rows.find(
      (r: { status: string; step?: string }) =>
        r.status === "running" && r.step === "submit",
    );
    assert.ok(
      submitRunningRow,
      `expected a running row with step=submit; steps seen: ${JSON.stringify(rows.map((r: { status: string; step?: string }) => ({ status: r.status, step: r.step })))}`,
    );
  },
);

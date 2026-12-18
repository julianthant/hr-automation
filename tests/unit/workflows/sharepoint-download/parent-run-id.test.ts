import { test } from "vitest";
import assert from "node:assert";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildSharePointRosterDownloadHandler, _resetInFlightForTests } from "@hr-automation/workflows/sharepoint-download/handler";

test("SharePoint download handler accepts parentRunId and forwards to runWorkflow", async (t) => {
  _resetInFlightForTests();
  const dir = join(tmpdir(), `sp-parent-${Date.now()}`);
  mkdirSync(dir, { recursive: true });

  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const capture = Promise.withResolvers<unknown>();
  const handler = buildSharePointRosterDownloadHandler({
    outDir: dir,
    runWorkflowFn: async (_wf, input) => {
      capture.resolve(input);
    },
    getEnv: (n) => (n === "ONBOARDING_ROSTER_URL" ? "https://example.com/file.xlsx" : undefined),
  });

  const resp = await handler({ id: "onboarding", parentRunId: "parent-run-xyz" });
  assert.equal(resp.kind, "accepted");
  const capturedInput = await capture.promise;
  assert.ok(capturedInput && typeof capturedInput === "object" && "parentRunId" in capturedInput);
  assert.equal(capturedInput.parentRunId, "parent-run-xyz");
});

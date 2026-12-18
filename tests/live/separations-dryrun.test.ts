import { findExistingTerminationTransaction } from "@hr-automation/systems/ucpath/transaction";
import { readTerminationJob } from "@hr-automation/systems/ucpath/termination-job";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import { Session } from "@hr-automation/browser/session";
import { runOneItem } from "@hr-automation/runtime/kernel/run-one-item";
import { launchBrowser } from "@hr-automation/browser/launch";
import { separationsWorkflow } from "@hr-automation/workflows/separations/workflow";
import { rowsDir } from "@hr-automation/tracker/paths";
import { log } from "@hr-automation/tracker/log";
import type { SystemConfig } from "@hr-automation/runtime/kernel/types";

const credsPresent = Boolean(process.env.UCPATH_USER_ID && process.env.UCPATH_PASSWORD);
const credentialFilePresent = existsSync(".auth/duo-webauthn.json");
const ready = credsPresent && credentialFilePresent;
const headless = process.env.HR_TEST_HEADED !== "1";

const DOC_ID = process.env.HR_DRYRUN_DOC_ID ?? "4361";

if (!ready) {
  console.log(
    `[live/separations-dryrun] SKIPPED — ${!credsPresent ? "UCPATH_USER_ID/PASSWORD missing in .env" : ".auth/duo-webauthn.json missing (run npm run duo:webauthn:enroll)"}`,
  );
}

const systems: SystemConfig[] = separationsWorkflow.config.systems;

const INTERNAL_ABORT_MS = 240_000;

const launchFn = async ({ system }: { system: SystemConfig }) => {
  const { browser, context, page } = await launchBrowser({
    headless,
    sessionDir: system.sessionDir,
    acceptDownloads: system.acceptDownloads,
  });
  return { page, context, browser };
};

interface TrackerRowLite {
  runId?: string;
  status?: string;
  step?: string;
  data?: Record<string, unknown>;
}

function readRunRows(trackerDir: string, workflow: string, runId: string): TrackerRowLite[] {
  const dir = rowsDir(trackerDir);
  if (!existsSync(dir)) return [];
  const out: TrackerRowLite[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.startsWith(`${workflow}-`) || !file.endsWith(".jsonl")) continue;
    const text = readFileSync(join(dir, file), "utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as TrackerRowLite;
        if (row.runId === runId) out.push(row);
      } catch (ignored) { void ignored; }
    }
  }
  return out;
}

describe.skipIf(!ready)(
  `live separations DRY-RUN terminal — runOneItem({ dryRun:true }) for a pending doc (${headless ? "headless" : "headed"})`,
  () => {
    it(
      "runs the full read path against a real pending doc and halts at 'Dry Run Complete' with NO writes",
      async () => {
        assert.equal(
          systems.length,
          3,
          `expected the 3 separations systems, resolved ${systems.length} (${systems.map((s) => s.id).join(", ")})`,
        );

        const abortController = new AbortController();
        let authAbortCleared = false;
        const abortTimer = setTimeout(() => {
          abortController.abort(
            new Error(
              `Separations AUTH did not complete within ${INTERNAL_ABORT_MS}ms — aborting to exit the Duo ceremony cleanly before the pool hard-kill`,
            ),
          );
        }, INTERNAL_ABORT_MS);
        abortTimer.unref?.();
        const clearAuthAbort = () => {
          if (authAbortCleared) return;
          authAbortCleared = true;
          clearTimeout(abortTimer);
        };

        const session = await Session.launch(systems, {
          launchFn,
          abortSignal: abortController.signal,
        });

        const trackerDir = mkdtempSync(join(tmpdir(), "hr-separations-dryrun-"));
        const runId = randomUUID();

        try {
          await session.page("kuali");
          await session.page("new-kronos");
          await session.page("ucpath");
          clearAuthAbort();

          log.step(
            `[live/separations-dryrun] DRY-RUN doc #${DOC_ID} — runId ${runId.slice(0, 8)} — tracker ${trackerDir}`,
          );

          const result = await runOneItem({
            wf: separationsWorkflow,
            session,
            item: { docId: DOC_ID, dryRun: true },
            itemId: DOC_ID,
            runId,
            trackerDir,
            callerPreEmits: false,
          });

          const rows = readRunRows(trackerDir, "separations", runId);
          log.step(
            `[live/separations-dryrun] emitted rows: ${rows
              .map((r) => `${r.status}${r.step ? `:${r.step}` : ""}`)
              .join(" → ")}`,
          );

          assert.equal(
            result.ok,
            true,
            `runOneItem must succeed (dry-run never writes) — got ${result.ok === false ? result.error : "ok"}`,
          );

          const done = rows.filter((r) => r.status === "done").at(-1);
          assert.ok(done, "a terminal 'done' row was emitted for the dry-run");
          assert.equal(
            done?.data?.status,
            "Dry Run Complete",
            "the dry run halted at the 'Dry Run Complete' terminal",
          );
          assert.equal(
            String(done?.data?.dryRun),
            "true",
            `the terminal row is marked dryRun (got ${JSON.stringify(done?.data?.dryRun)})`,
          );

          const skippedSteps = new Set(
            rows.filter((r) => r.status === "skipped" && r.step).map((r) => r.step as string),
          );
          assert.ok(
            skippedSteps.has("ucpath-transaction"),
            `ucpath-transaction (the UCPath Smart HR submit) must be skipped in dry-run — skipped: [${[...skippedSteps].join(", ")}]`,
          );
          assert.ok(
            skippedSteps.has("kuali-finalization"),
            `kuali-finalization (the Kuali finalization save) must be skipped in dry-run — skipped: [${[...skippedSteps].join(", ")}]`,
          );

          if (process.env.HR_DRYRUN_VERIFY_PENDING === "1") {
            const data = Object.assign({}, ...rows.map(row => row.data)) as Record<string, string>;
            const job = { emplRecord: data.emplRecord, positionNumber: data.positionNumber, jobCode: data.jobCode };
            const page = await session.page("ucpath");
            const receipt = await findExistingTerminationTransaction(page, data.eid, data.terminationEffDate, job, data.separationComment);
            assert.equal(receipt.txnNumber, data.transactionNumber);
            const { getContentFrame } = await import("@hr-automation/systems/ucpath/selectors");
            const shown = await readTerminationJob(getContentFrame(page));
            assert.equal(shown.emplRecord, job.emplRecord);
            assert.equal(shown.positionNumber, job.positionNumber);
            log.success(`[live/separations-dryrun] verified pending receipt ${receipt.txnNumber} for record ${job.emplRecord}, position ${job.positionNumber}`);
          }

          log.success(
            `[live/separations-dryrun] doc #${DOC_ID} reached 'Dry Run Complete' — UCPath submit + Kuali finalization both skipped, no employee terminated, no document finalized`,
          );
        } finally {
          clearAuthAbort();
          await session.close();
        }
      },
      600_000,
    );
  },
);

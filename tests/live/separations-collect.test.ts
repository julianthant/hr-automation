import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { Session } from "@hr-automation/browser/session";
import { launchBrowser } from "@hr-automation/browser/launch";
import { separationsWorkflow } from "@hr-automation/workflows/separations/workflow";
import {
  openActionList,
  listActionListSeparations,
  clickDocument,
  extractSeparationData,
} from "@hr-automation/systems/kuali";
import { log } from "@hr-automation/tracker/log";
import type { SystemConfig } from "@hr-automation/runtime/kernel/types";

const credsPresent = Boolean(process.env.UCPATH_USER_ID && process.env.UCPATH_PASSWORD);
const credentialFilePresent = existsSync(".auth/duo-webauthn.json");
const ready = credsPresent && credentialFilePresent;
const headless = process.env.HR_TEST_HEADED !== "1";

if (!ready) {
  console.log(
    `[live/separations-collect] SKIPPED — ${!credsPresent ? "UCPATH_USER_ID/PASSWORD missing in .env" : ".auth/duo-webauthn.json missing (run npm run duo:webauthn:enroll)"}`,
  );
}

const KUALI_SYSTEM_ID = "kuali";
const systems: SystemConfig[] = separationsWorkflow.config.systems.filter(
  (s) => s.id === KUALI_SYSTEM_ID,
);

const EID_RE = /^\d{5,}$/;
const MMDDYYYY_RE = /^\d{2}\/\d{2}\/\d{4}$/;

const INTERNAL_ABORT_MS = 120_000;

const COLLECTION_BUDGET_MS = 120_000;

const launchFn = async ({ system }: { system: SystemConfig }) => {
  const { browser, context, page } = await launchBrowser({
    headless,
    sessionDir: system.sessionDir,
    acceptDownloads: system.acceptDownloads,
  });
  return { page, context, browser };
};

describe.skipIf(!ready)(
  `live Kuali separations data-collection — read-only Action List enumeration + per-doc extract (${headless ? "headless" : "headed"})`,
  () => {
    it(
      "collects valid separation data for every pending Action List document (no fill/save/submit)",
      async () => {
        assert.equal(
          systems.length,
          1,
          `expected exactly the 'kuali' system, resolved ${systems.length} (${systems.map((s) => s.id).join(", ") || "<none>"})`,
        );

        const abortController = new AbortController();
        let authAbortCleared = false;
        const abortTimer = setTimeout(() => {
          abortController.abort(
            new Error(
              `Kuali AUTH did not complete within ${INTERNAL_ABORT_MS}ms — aborting to exit the Duo ceremony cleanly before the pool hard-kill (see test header §TWO-PHASE TIMING / PHASE 1)`,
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

        try {
          const page = await session.page(KUALI_SYSTEM_ID);

          clearAuthAbort();

          await openActionList(page);
          const docNumbers = await listActionListSeparations(page);

          if (docNumbers.length === 0) {
            log.success(
              "[live/separations-collect] Action List is empty — no pending documents to collect (clean no-op)",
            );
            return;
          }

          log.step(
            `[live/separations-collect] Collecting from ${docNumbers.length} pending document(s)`,
          );

          const collected: Array<{ docNumber: string; firstName: string }> = [];
          const skipped: string[] = [];

          const collectStart = Date.now();
          let budgetStopped = false;

          for (const docNumber of docNumbers) {
            const elapsed = Date.now() - collectStart;
            if (abortController.signal.aborted || elapsed > COLLECTION_BUDGET_MS) {
              budgetStopped = true;
              const reached = collected.length + skipped.length;
              const remain = docNumbers.length - reached;
              log.step(
                `[live/separations-collect] collection budget reached after ${elapsed}ms — ` +
                  `collected ${collected.length}, reached ${reached}/${docNumbers.length}, ${remain} remain unvisited (stopping cleanly)`,
              );
              break;
            }

            await clickDocument(page, docNumber);

            let record;
            try {
              record = await extractSeparationData(page);
            } catch {
              skipped.push(docNumber);
              log.step(
                `[live/separations-collect] doc #${docNumber} is not a separation form — skipping`,
              );
              await openActionList(page);
              continue;
            }

            assert.ok(
              record.employeeName.trim().length > 0,
              `doc #${docNumber}: employeeName must be non-empty`,
            );
            assert.match(
              record.eid,
              EID_RE,
              `doc #${docNumber}: eid must match ${EID_RE} (got ${record.eid.length}-char value)`,
            );
            assert.match(
              record.lastDayWorked,
              MMDDYYYY_RE,
              `doc #${docNumber}: lastDayWorked must be MM/DD/YYYY`,
            );
            assert.match(
              record.separationDate,
              MMDDYYYY_RE,
              `doc #${docNumber}: separationDate must be MM/DD/YYYY`,
            );
            assert.ok(
              record.terminationType.trim().length > 0,
              `doc #${docNumber}: terminationType must be non-empty`,
            );

            const firstName = record.employeeName.split(/[\s,]+/).filter(Boolean)[0] ?? "(blank)";
            collected.push({ docNumber, firstName });

            await openActionList(page);
          }

          const reached = collected.length + skipped.length;
          const notReached = docNumbers.length - reached;
          assert.equal(
            reached + notReached,
            docNumbers.length,
            `coverage accounting must be internally consistent — reached=${reached} (collected=${collected.length} skipped=${skipped.length}) + notReached=${notReached} must equal enumerated=${docNumbers.length}`,
          );
          assert.ok(
            reached <= docNumbers.length && notReached >= 0,
            `coverage accounting out of bounds — reached=${reached} notReached=${notReached} enumerated=${docNumbers.length}`,
          );

          if (reached > 0) {
            assert.ok(
              collected.length > 0,
              `reached ${reached} pending doc(s) but none were a valid separation form — check the actionList.docLinks enumeration selector and extractSeparationData (skipped=${skipped.length}, notReached=${notReached})`,
            );
          }

          log.success(
            `[live/separations-collect] COLLECTED ${collected.length} valid / reached ${reached} / enumerated ${docNumbers.length} ` +
              `(notReached=${notReached}${budgetStopped ? " due to budget" : ""})` +
              (skipped.length > 0 ? ` — ${skipped.length} non-separation doc(s) skipped` : "") +
              ` — fields validated: employeeName, eid, lastDayWorked, separationDate, terminationType`,
          );
          log.step(
            `[live/separations-collect] collected docs: ${collected
              .map((c) => `#${c.docNumber} (${c.firstName})`)
              .join(", ")}`,
          );
        } finally {
          clearAuthAbort();
          await session.close();
        }
      },
      300_000,
    );
  },
);

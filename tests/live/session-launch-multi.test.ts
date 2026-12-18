import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { Session } from "@hr-automation/browser/session";
import { launchBrowser } from "@hr-automation/browser/launch";
import { separationsWorkflow } from "@hr-automation/workflows/separations/workflow";
import type { SystemConfig } from "@hr-automation/runtime/kernel/types";

const credsPresent = Boolean(process.env.UCPATH_USER_ID && process.env.UCPATH_PASSWORD);
const credentialFilePresent = existsSync(".auth/duo-webauthn.json");
const ready = credsPresent && credentialFilePresent;
const headless = process.env.HR_TEST_HEADED !== "1";

if (!ready) {
  console.log(
    `[live/session-launch-multi] SKIPPED — ${!credsPresent ? "UCPATH_USER_ID/PASSWORD missing in .env" : ".auth/duo-webauthn.json missing (run npm run duo:webauthn:enroll)"}`,
  );
}

const SELECTED_SYSTEM_IDS = ["kuali", "new-kronos"] as const;
const systems: SystemConfig[] = separationsWorkflow.config.systems.filter((s) =>
  (SELECTED_SYSTEM_IDS as readonly string[]).includes(s.id),
);

const INTERNAL_ABORT_MS = 90_000;

const launchFn = async ({ system }: { system: SystemConfig }) => {
  const { browser, context, page } = await launchBrowser({
    headless,
    sessionDir: system.sessionDir,
    acceptDownloads: system.acceptDownloads,
  });
  return { page, context, browser };
};

describe.skipIf(!ready)(
  `live multi-system auth — parallel-staggered hands-off Duo across [${SELECTED_SYSTEM_IDS.join(", ")}] (${headless ? "headless" : "headed"})`,
  () => {
    it(
      "authenticates ≥2 systems hands-off via the parallel-staggered path",
      async () => {
        assert.ok(
          systems.length >= 2,
          `expected ≥2 systems for the parallel-staggered path, resolved ${systems.length} from separations (${systems.map((s) => s.id).join(", ") || "<none>"})`,
        );

        const abortController = new AbortController();
        const abortTimer = setTimeout(() => {
          abortController.abort(
            new Error(
              `multi-system hands-off auth did not complete within ${INTERNAL_ABORT_MS}ms — aborting to exit the Duo ceremony cleanly before the pool hard-kill (see test header §SAFETY)`,
            ),
          );
        }, INTERNAL_ABORT_MS);
        abortTimer.unref?.();

        const session = await Session.launch(systems, {
          settleMs: 2_000,
          staggerMs: 5_000,
          maxConcurrentDuos: 1,
          launchFn,
          abortSignal: abortController.signal,
        });

        try {
          const pages = await Promise.all(systems.map((s) => session.page(s.id)));

          for (let i = 0; i < systems.length; i++) {
            const url = pages[i].url();
            assert.ok(
              !/a5\.ucsd\.edu|duosecurity\.com|shibboleth|\/idp\//i.test(url),
              `system '${systems[i].id}' did not reach an authenticated page — still on an SSO/Duo URL: ${url}`,
            );
          }
        } finally {
          clearTimeout(abortTimer);
          await session.close();
        }
      },
      INTERNAL_ABORT_MS + 30_000,
    );
  },
);

import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { launchBrowser } from "@hr-automation/browser/launch";
import { DUO_LOGIN_FLOWS } from "@hr-automation/systems/auth/duo-login-flows";

const credsPresent = Boolean(process.env.UCPATH_USER_ID && process.env.UCPATH_PASSWORD);
const credentialFilePresent = existsSync(".auth/duo-webauthn.json");
const ready = credsPresent && credentialFilePresent;
const headless = process.env.HR_TEST_HEADED !== "1";

if (!ready) {
  console.log(
    `[live/auth] SKIPPED — ${!credsPresent ? "UCPATH_USER_ID/PASSWORD missing in .env" : ".auth/duo-webauthn.json missing (run npm run duo:webauthn:enroll)"}`,
  );
}

describe.skipIf(!ready)(
  `live auth smoke — hands-off Duo across ${DUO_LOGIN_FLOWS.length} SSO flows (${headless ? "headless" : "headed"})`,
  () => {
    for (const flow of DUO_LOGIN_FLOWS) {
      it(`logs into ${flow.label} hands-off`, async () => {
        const session = await launchBrowser({ headless });
        try {
          const ok = await flow.run(session.page);
          assert.ok(
            ok,
            `${flow.label} login did not reach its authenticated landing page (returned falsy). ` +
              `Check the logs above for where the SSO/Duo flow stalled.`,
          );
        } finally {
          await session.browser?.close();
        }
      });
    }
  },
);

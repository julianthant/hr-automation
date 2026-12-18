import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launchBrowser } from "@hr-automation/browser/launch";
import { loginToOnBase } from "@hr-automation/systems/auth/login";
import {
  openImportDocument,
  onbaseSelectors,
  classifyOnbasePage,
} from "@hr-automation/systems/onbase";

const credsPresent = Boolean(process.env.UCPATH_USER_ID && process.env.UCPATH_PASSWORD);
const credentialFilePresent = existsSync(".auth/duo-webauthn.json");
const ready = credsPresent && credentialFilePresent;
const headless = process.env.HR_TEST_HEADED !== "1";

if (!ready) {
  console.log(
    `[live/onbase-import] SKIPPED — ${!credsPresent ? "UCPATH_USER_ID/PASSWORD missing in .env" : ".auth/duo-webauthn.json missing (run npm run duo:webauthn:enroll)"}`,
  );
}

const INTERNAL_ABORT_MS = 150_000;

describe.skipIf(!ready)(`live onbase import-form (${headless ? "headless" : "headed"})`, () => {
  it(
    "authenticates and opens the Import Document form (no regression in the hardened nav)",
    async () => {
      const { browser, page } = await launchBrowser({ headless });
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), INTERNAL_ABORT_MS);
      try {
        const ok = await loginToOnBase(page, undefined, abort.signal);
        clearTimeout(timer);
        assert.ok(ok, "loginToOnBase returned falsy — did not reach the authenticated NavPanel");

        const state = await classifyOnbasePage(page);
        assert.equal(
          state,
          "authenticated",
          `expected an authenticated NavPanel after login, got "${state}" (URL: ${page.url()})`,
        );

        await openImportDocument(page);

        const frame = onbaseSelectors.importForm.frame(page);
        const ucpathIdVisible = await onbaseSelectors.importForm
          .ucpathIdInput(frame)
          .isVisible({ timeout: 10_000 })
          .catch(() => false);
        assert.ok(
          ucpathIdVisible,
          "Import Document form opened but the UCPath ID field was not visible",
        );

        const dir = resolve(".screenshots/onbase");
        mkdirSync(dir, { recursive: true });
        await page.screenshot({ path: resolve(dir, "live-import-form.png") });
      } finally {
        clearTimeout(timer);
        await browser?.close();
      }
    },
    300_000,
  );
});

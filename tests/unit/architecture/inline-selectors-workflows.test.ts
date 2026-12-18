import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { repoRelative, walkFiles } from "./helpers/guard-files.js";
import { collectInlineSelectors } from "../../_utils/inline-selectors.js";

describe("inline-selectors guard: packages/workflows/src", () => {
  it("permits only the existing emergency contact processing probe", () => {
    const files = walkFiles("packages/workflows/src", { extensions: [".ts"] }).map(repoRelative);
    assert.deepEqual(collectInlineSelectors(files), {
      "packages/workflows/src/definitions/emergency-contact/enter.ts": ["page.locator(processingSelector)"],
    }, "Move new locators to the owning selectors.ts and record their evidence in selectors.json");
  });
});

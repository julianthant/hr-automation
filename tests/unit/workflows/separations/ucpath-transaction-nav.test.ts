import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { decideUcpathTransactionSmartHrNav } from "@hr-automation/workflows/separations/steps/ucpath-transaction";

describe("decideUcpathTransactionSmartHrNav", () => {
  it("skips only when already on non-SS Smart HR and no SS lookup ran", () => {
    assert.equal(
      decideUcpathTransactionSmartHrNav({
        alreadyAtSmartHR: true,
        ranSsSmartHrLookup: false,
      }),
      "skip",
    );
  });

  it("navigates after an SS Smart HR lookup even if alreadyAtSmartHR was true", () => {
    assert.equal(
      decideUcpathTransactionSmartHrNav({
        alreadyAtSmartHR: true,
        ranSsSmartHrLookup: true,
      }),
      "navigate",
    );
  });

  it("navigates when not already at Smart HR", () => {
    assert.equal(
      decideUcpathTransactionSmartHrNav({
        alreadyAtSmartHR: false,
        ranSsSmartHrLookup: false,
      }),
      "navigate",
    );
  });
});

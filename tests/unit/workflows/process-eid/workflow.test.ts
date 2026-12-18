import { privateValue } from "@hr-automation/platform/private-data";
import { describe, test } from "vitest";
import assert from "node:assert/strict";

import { deriveProcessEidResult } from "@hr-automation/workflows/process-eid/workflow";
import type { TransactionEidLookupResult } from "@hr-automation/systems/ucpath/ss-smart-hr";

function lookupResult(
  overrides: Partial<TransactionEidLookupResult>,
): TransactionEidLookupResult {
  return {
    transactionFound: true,
    transactionId: "T002235451",
    eid: "",
    approvalStatus: "Pending",
    effectiveDate: "2026-09-28",
    ucpathName: privateValue("name:6168ff06af447daa"),
    ...overrides,
  };
}

describe("deriveProcessEidResult", () => {
  test("returns Found only when the exact transaction has an assigned EID", () => {
    assert.equal(
      deriveProcessEidResult(lookupResult({ eid: privateValue("id:bf5c81799e6f558c") })),
      "Found",
    );
  });

  test("returns Pending when the exact transaction exists without an EID", () => {
    assert.equal(deriveProcessEidResult(lookupResult({ eid: "" })), "Pending");
  });

  test("returns Not found when the exact roster transaction is absent", () => {
    assert.equal(
      deriveProcessEidResult(
        lookupResult({
          transactionFound: false,
          eid: "",
          approvalStatus: "",
          effectiveDate: "",
          ucpathName: "",
        }),
      ),
      "Not found",
    );
  });
});

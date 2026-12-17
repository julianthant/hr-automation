import assert from "node:assert/strict";
import { test } from "vitest";
import { parseRunEntries, parseTypedRunInputs } from "@hr-automation/contracts/input-run-registry";
import { salaryCostTransferItemId } from "@hr-automation/contracts/inputs/salary-cost-transfer";
import { derivePersonLookupItemId } from "@hr-automation/contracts/inputs/person-lookup";

const draft = { kind: "new", priority: false, dryRun: false, preset: "full" } as const;

test("single-item workflows keep worksheet punctuation and reject compound employee IDs", () => {
  assert.deepEqual(parseRunEntries("process-eid", " Fall,   Session; 2 ").inputs, [
    { source: "roster-sheet", sheet: "Fall, Session; 2" },
  ]);
  assert.deepEqual(parseTypedRunInputs({ ...draft, workflow: "comp-update", text: " 00042 ", dryRun: true }),
    [{ emplId: "00042", dryRun: true }]);
  assert.throws(() => parseRunEntries("comp-update", "10000001,10000002"), /one numeric/);
});

test("employee lists keep leading zeroes, deduplicate entries and reject unsupported options", () => {
  for (const workflow of ["oath-signature", "kronos-pay-rule"]) {
    assert.deepEqual(parseRunEntries(workflow, " 00001; 00002\n00001, "), {
      entries: ["00001", "00002"], normalized: "00001, 00002", inputs: [{ emplId: "00001" }, { emplId: "00002" }],
    });
    assert.throws(() => parseRunEntries(workflow, "00001,abc"), /numeric/);
    assert.throws(() => parseTypedRunInputs({ ...draft, workflow, text: "00001", dryRun: true }), /options/);
  }
});

test("calendar normalization and transfer identity distinguish positions on the same day", () => {
  assert.deepEqual(parseRunEntries("work-study", "10000001 2/9/2028; 10000001 02/09/2028").inputs,
    [{ emplId: "10000001", effectiveDate: "02/09/2028" }]);
  const item = { emplId: "10000001", effectiveDate: "02/29/2028", positionNumber: "00012345" };
  assert.equal(salaryCostTransferItemId(item), "10000001-00012345-2028-02-29");
  assert.equal(salaryCostTransferItemId({ ...item, positionNumber: "00012346" }), "10000001-00012346-2028-02-29");
});

test("lookup identity masks identifiers while the draft retains explicit CRM choices", () => {
  const lookup = { ...draft, workflow: "person-lookup", text: "Sample, Quinn, 01/02/2000, x", mode: "match" };
  const match = { mode: "match", lastName: "Sample", firstName: "Quinn", dob: "01/02/2000" } as const;
  assert.equal(derivePersonLookupItemId(match), "Sample, Quinn (DOB)");
  assert.deepEqual(parseTypedRunInputs({ ...lookup, crmCheck: true }), [{ ...match, crmCheck: true }]);
  assert.throws(() => parseTypedRunInputs(lookup), /options/);
  assert.throws(() => parseTypedRunInputs({ ...lookup, crmCheck: true, mode: "other" }), /mode/);
});

test("hire type and dry run travel together while CRM downloads accept mixed identifiers", () => {
  const email = "sample@example.invalid";
  assert.deepEqual(parseTypedRunInputs({ ...draft, workflow: "onboarding", text: email, dryRun: true, mode: "rehire" }),
    [{ email, mode: "rehire", dryRun: true }]);
  assert.deepEqual(parseTypedRunInputs({ ...draft, workflow: "crm-doc-download", text: "00001; " + email }),
    [{ emplId: "00001" }, { email }]);
  assert.throws(() => parseTypedRunInputs({ ...draft, workflow: "onboarding", text: email }), /mode/);
  assert.throws(() => parseTypedRunInputs({ ...draft, workflow: "ocr", text: email }), /typed runs/);
});

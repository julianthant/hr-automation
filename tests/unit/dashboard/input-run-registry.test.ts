import { getInputRunPresentation } from "../../../apps/dashboard/src/lib/input-run-presentation.js";
import { test } from "vitest";
import assert from "node:assert/strict";

import {
  applyInputRunOptions,
  parseCrmDocDownloadInputs,
  parsePersonLookupInputs,
  parsePersonLookupMatchInputs,
  parseProcessEidSheet,
} from "@hr-automation/contracts/input-run-registry";

test("person-lookup input run accepts EIDs and names separated by semicolons", () => {
  const parsed = parsePersonLookupInputs("10873698; Battistessa, Johnnie");

  assert.deepEqual(parsed, {
    ok: true,
    inputs: [
      { emplId: "10873698" },
      { name: "Battistessa, Johnnie" },
    ],
  });
});

test("person-lookup input run rejects empty input", () => {
  assert.deepEqual(parsePersonLookupInputs(" ; "), {
    ok: false,
    error: "Enter at least one EID or name",
  });
});

test("person-lookup is visible in the dashboard input-run registry", () => {
  const config = getInputRunPresentation("person-lookup");

  assert.ok(config);
  assert.match(config.placeholder, /EIDs or names/);
  assert.equal(config.supportsCrmCheck, true);
  assert.deepEqual(
    config.modes?.map((mode) => ({
      key: mode.key,
      label: mode.label,
      crmCheckDefault: mode.crmCheckDefault,
    })),
    [
      { key: "search", label: "Search", crmCheckDefault: true },
      { key: "match", label: "Match", crmCheckDefault: false },
    ],
  );
});

test("person-lookup Match mode parses semicolon-delimited legal names with DOB/SSN fields", () => {
  assert.deepEqual(
    parsePersonLookupMatchInputs(
      "Reyes, Marta, 01/02/1980, x; van Buren, John, x, 123456789",
    ),
    {
      ok: true,
      inputs: [
        {
          mode: "match",
          lastName: "Reyes",
          firstName: "Marta",
          dob: "01/02/1980",
        },
        {
          mode: "match",
          lastName: "Van Buren",
          firstName: "John",
          ssn: "123456789",
        },
      ],
    },
  );
});

test("person-lookup Match mode surfaces the offending record when both identifiers are absent", () => {
  assert.deepEqual(parsePersonLookupMatchInputs("Reyes, Marta, X, x"), {
    ok: false,
    error: 'Person Lookup Match input "Reyes, Marta, X, x" cannot use x for both DOB and SSN',
  });
});

test("process-eid input run accepts one exact roster worksheet label", () => {
  assert.deepEqual(parseProcessEidSheet("  September   14  "), {
    ok: true,
    inputs: [{ source: "roster-sheet", sheet: "September 14" }],
  });

  const config = getInputRunPresentation("process-eid");
  assert.ok(config);
  assert.match(config.placeholder, /worksheet label/i);
});

test("process-eid input run rejects an empty worksheet label", () => {
  assert.deepEqual(parseProcessEidSheet(" \n\t "), {
    ok: false,
    error: "Enter a roster worksheet label, or the full path to a roster .xlsx/.csv",
  });
});

test("process-eid input run takes a roster file path instead of a worksheet label", () => {
  assert.deepEqual(
    parseProcessEidSheet("  /Users/me/Downloads/26-27 Student Applicants(Sept 28).csv  "),
    {
      ok: true,
      inputs: [
        {
          source: "roster-sheet",
          rosterPath: "/Users/me/Downloads/26-27 Student Applicants(Sept 28).csv",
        },
      ],
    },
  );
  // A bare filename is a path too — it is the extension that decides.
  assert.deepEqual(parseProcessEidSheet("roster.xlsx"), {
    ok: true,
    inputs: [{ source: "roster-sheet", rosterPath: "roster.xlsx" }],
  });
});

test("process-eid input run rejects a path whose file cannot be a roster", () => {
  assert.deepEqual(parseProcessEidSheet("/Users/me/Downloads/roster.pdf"), {
    ok: false,
    error: "A roster path must end in .csv or .xlsx",
  });
});

test("input-run options fold the selected mode and explicit CRM state onto every item", () => {
  assert.deepEqual(
    applyInputRunOptions(
      [{ name: "Reyes, Marta" }, { emplId: "10873698" }],
      { mode: "search", crmCheck: false },
    ),
    [
      { name: "Reyes, Marta", mode: "search", crmCheck: false },
      { emplId: "10873698", mode: "search", crmCheck: false },
    ],
  );
});

test("work-study input run accepts EID and effective-date pairs", () => {
  const config = getInputRunPresentation("work-study");

  assert.ok(config);
  assert.equal(config.supportsDryRun, true);
  assert.deepEqual(config.parseInput("12345 9/13/2026, 67890 10/01/2026"), {
    ok: true,
    inputs: [
      { emplId: "12345", effectiveDate: "09/13/2026" },
      { emplId: "67890", effectiveDate: "10/01/2026" },
    ],
  });
});

test("work-study input run rejects the entire input if a pair is missing its date or has an impossible date", () => {
  const config = getInputRunPresentation("work-study");

  assert.ok(config);
  assert.equal(config.parseInput("12345 9/13/2026, 67890").ok, false);
  assert.equal(config.parseInput("12345 9/31/2026").ok, false);
});

test("crm-doc-download input run accepts EIDs separated by commas", () => {
  const config = getInputRunPresentation("crm-doc-download");

  assert.ok(config);
  assert.match(config.placeholder, /EIDs/);
  assert.deepEqual(config.parseInput("10873698, 10000002"), {
    ok: true,
    inputs: [{ emplId: "10873698" }, { emplId: "10000002" }],
  });
});

test("crm-doc-download input run accepts emails and EIDs interchangeably", () => {
  assert.deepEqual(
    parseCrmDocDownloadInputs("10873698, alex@example.invalid, casey@example.invalid"),
    {
      ok: true,
      inputs: [
        { emplId: "10873698" },
        { email: "alex@example.invalid" },
        { email: "casey@example.invalid" },
      ],
    },
  );
});

test("crm-doc-download input run mentions emails in its placeholder", () => {
  const config = getInputRunPresentation("crm-doc-download");

  assert.ok(config);
  assert.match(config.placeholder, /emails/);
  assert.ok(config.placeholder.includes("alex@example.invalid"));
});

test("crm-doc-download input run rejects a token that is neither EID nor email", () => {
  const parsed = parseCrmDocDownloadInputs("not-an-id");

  assert.equal(parsed.ok, false);
  assert.deepEqual(parsed, {
    ok: false,
    error: 'Expected an EID (5+ digits) or email: "not-an-id"',
  });
});

test("crm-doc-download input run rejects empty input", () => {
  assert.deepEqual(parseCrmDocDownloadInputs("  ,  "), {
    ok: false,
    error: "Enter at least one EID or email",
  });
});

test("onboarding input run accepts comma-separated emails and opts into dry-run", () => {
  const config = getInputRunPresentation("onboarding");

  assert.ok(config);
  assert.match(config.placeholder, /emails/);
  assert.ok(config.placeholder.includes("alex@example.invalid, casey@example.invalid"));
  assert.equal(config.supportsDryRun, true);
  assert.deepEqual(config.parseInput("alex@example.invalid, casey@example.invalid"), {
    ok: true,
    inputs: [{ email: "alex@example.invalid" }, { email: "casey@example.invalid" }],
  });
});

test("onboarding input run rejects a malformed email", () => {
  const config = getInputRunPresentation("onboarding");

  assert.ok(config);
  const parsed = config.parseInput("not-an-email");
  assert.equal(parsed.ok, false);
});

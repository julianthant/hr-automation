import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { repoRelative, walkFiles } from "../architecture/helpers/guard-files.js";
import { collectInlineSelectors, inlineSelectors } from "../../_utils/inline-selectors.js";

const LOGIN_PROBES = [
  "await page.getByRole(\"link\", { name: \"University of California, San Diego\" }).click({ timeout: 10_000 });",
  "page.getByRole(\"button\", { name: /log in to ucpath/i }).or(",
  "page.getByRole(\"link\", { name: /log in to ucpath/i }),",
  "const adDropdown = page.locator(\"select\");",
  "if (await page.locator(\"text=Manage My Department\").count() > 0) {",
  "await page.locator(\"#ssousername\").fill(userId, { timeout: 10_000 });",
  "await page.locator(\"#ssopassword\").fill(password, { timeout: 5_000 });",
  "(await p.locator(\"text=Manage My Department\").count()) > 0,",
];

const reviewed = {
  "packages/systems/src/auth/login.ts": [
    "page.getByRole(\"link\", { name: \"University of California, San Diego\" })",
    "page.getByRole(\"button\", { name: /log in to ucpath/i })",
    "page.getByRole(\"link\", { name: /log in to ucpath/i })",
    "page.locator(\"select\")",
    "page.locator(\"text=Manage My Department\")",
    "page.locator(\"#ssousername\")",
    "page.locator(\"#ssopassword\")",
    "p.locator(\"text=Manage My Department\")"
  ],
  "packages/systems/src/crm/history.ts": [
    "rows.nth(i).locator(\":scope > td, :scope > th\")"
  ],
  "packages/systems/src/crm/search.ts": [
    "rows.locator(\"a\")"
  ],
  "packages/systems/src/i9/create.ts": [
    "errorSummary.locator(\"..\").locator(\"div\")",
    "errorSummary.locator(\"..\")",
    "errorSummary.locator(\"..\").locator(\"div\")",
    "errorSummary.locator(\"..\")"
  ],
  "packages/systems/src/i9/search.ts": [
    "row .getByRole(\"link\", { name: new RegExp(`^${escapeRegExp(result.lastName)}$`, \"i\") })",
    "row.getByRole(\"link\")",
    "row.getByRole(\"gridcell\")",
    "row.getByRole(\"link\")"
  ],
  "packages/systems/src/i9/signer.ts": [
    "row.getByRole(\"cell\")",
    "page.getByText(\"Electronic I-9 Audit Trail\")",
    "page.getByText(\"Audit History\")"
  ],
  "packages/systems/src/kuali/navigate.ts": [
    "deptCombo.locator(\"option\")"
  ],
  "packages/systems/src/old-kronos/reports.ts": [
    "f.locator(sel)",
    "wsFrame.locator(\"select\")",
    "select.locator(\"option\")"
  ],
  "packages/systems/src/ucpath/job-summary.ts": [
    "page.frameLocator(\"#main_target_win0\").locator(\"body\")",
    "page.frameLocator(\"#main_target_win0\")",
    "page.locator(\"body\")",
    "page.frameLocator(\"#main_target_win0\")",
    "root .getByText(\"No matching values were found.\")",
    "page.frameLocator(\"#main_target_win0\")",
    "page.frameLocator(\"#main_target_win0\")"
  ],
  "packages/systems/src/ucpath/navigate.ts": [
    "frame.locator(processingSelector)",
    "page.locator(\"#pt_modalMask, .ps_modalmask\")",
    "page.frameLocator(\"#main_target_win0\")"
  ],
  "packages/systems/src/ucpath/ss-smart-hr.ts": [
    "frame .locator(\"body\")",
    "frame .locator(\"body\")",
    "frame.locator(\"body\")"
  ],
  "packages/systems/src/ucpath/transaction.ts": [
    "frame.locator(\"body\")",
    "frame.locator(\"input[type=button], input[type=submit], button, a[role=button]\")",
    "txnFrame.getByRole(\"link\", { name: linkText })",
    "frame.getByRole(\"link\", { name: linkText })",
    "frame.locator(\"body\")",
    "frame.locator(\"body\")",
    "frame.locator(\"body\")",
    "frame.locator(\"body\")"
  ]
};

describe("inline-selectors guard", () => {
  it("pins each reviewed locator and its multiplicity outside system registries", () => {
    const files = walkFiles("packages/systems/src", { extensions: [".ts"] }).map(repoRelative)
      .filter(file => !/\/(?:selectors|types|index)\.ts$|\/common\//.test(file));
    assert.deepEqual(collectInlineSelectors(files), reviewed,
      "Move new locators to the owning selectors.ts and record their evidence in selectors.json");
    const login = readFileSync("packages/systems/src/auth/login.ts", "utf8");
    const probes = login.split("\n").map(line => line.trim()).filter(line => LOGIN_PROBES.includes(line));
    assert.deepEqual(probes, LOGIN_PROBES);
  });

  it("counts nested, repeated and multiline calls even when a legacy marker is present", () => {
    const source = [
      "// allow-inline-selectors",
      'page.locator(',
      '  "form").getByPlaceholder("Search"); // allow-inline-selector',
      'page["getByText"]("Ready");',
      'page["getByText"]("Ready");',
      'const text = "page.locator(example)";',
    ].join("\n");
    assert.deepEqual(inlineSelectors("fixture.ts", source), [
      'page.locator( "form").getByPlaceholder("Search")', 'page.locator( "form")',
      'page["getByText"]("Ready")', 'page["getByText"]("Ready")',
    ]);
  });
});

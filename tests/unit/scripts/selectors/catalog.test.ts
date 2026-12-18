// tests/unit/scripts/selectors/catalog.test.ts
import { execFileSync } from "node:child_process";
import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { extractSelectors, readSelectors, renderCatalog } from "../../../../tooling/selectors/catalog.js";

const evidence = (name: string) => ({
  name,
  summary: "Open the search panel.",
  tags: ["search", "panel"],
  verifiedDate: "2026-03-16",
});

test("catalog joins exported functions, arrows and nested groups by qualified name", () => {
  const src = [
    "function internal() {}",
    "export function open() {}",
    "export const search = () => true;",
    "export const ui = { tab: { open: () => true } };",
  ].join("\n");
  const records = extractSelectors("test.ts", src, [
    evidence("ui.tab.open"), { ...evidence("search"), tags: [], verifiedDate: null }, evidence("open"),
  ]);
  assert.deepEqual(records, [
    { ...evidence("open"), line: 2 },
    { ...evidence("search"), tags: [], verifiedDate: null, line: 3 },
    { ...evidence("ui.tab.open"), line: 4 },
  ]);
});

test("selector evidence must match the registry exactly and carry valid verification dates", () => {
  const src = "export const find = () => true;";
  const find = evidence("find");
  assert.throws(() => extractSelectors("test.ts", src, []), /missing/);
  assert.throws(() => extractSelectors("test.ts", src, [find, find]), /duplicate/);
  assert.throws(() => extractSelectors("test.ts", src, [find, evidence("old")]), /stale/);
  assert.throws(() => extractSelectors("test.ts", src, [{ ...find, verifiedDate: "2026-02-30" }]), /date/);
});

test("renderCatalog produces stable markdown", () => {
  const md = renderCatalog("xyz", [
    {
      name: "smartHR.tab.personalData",
      summary: "Personal data tab.",
      tags: ["tab", "personal"],
      verifiedDate: "2026-03-16",
      line: 42,
    },
  ]);
  assert.match(md, /^# xyz — Selector Catalog$/m);
  assert.match(md, /## `smartHR\.tab\.personalData\(\)` — verified 2026-03-16/);
  assert.match(md, /\*\*Tags:\*\* tab, personal/);
  assert.match(md, /\*\*Source:\*\* \[`packages\/systems\/src\/xyz\/selectors\.ts:42`\]/);
});

test("committed SELECTORS.md matches regenerated catalog (drift gate)", () => {
  const SYSTEMS_DIR = "packages/systems/src";
  const normalizeDate = (md: string): string =>
    md.replace(/regenerated \d{4}-\d{2}-\d{2}/g, "regenerated <date>");

  const systemsWithSelectors = readdirSync(SYSTEMS_DIR).filter((sys) => {
    try {
      return statSync(join(SYSTEMS_DIR, sys, "selectors.ts")).isFile();
    } catch {
      return false;
    }
  });

  // Sanity: confirm the catalog covers the systems we expect. Guards against
  // a future selectors.ts being added but never wired into the catalog walk.
  assert.deepEqual(systemsWithSelectors.sort(), [
    "crm", "i9", "kuali", "new-kronos", "old-kronos", "onbase", "servicenow", "sharepoint", "ucpath",
  ]);

  for (const sys of systemsWithSelectors) {
    const catalogPath = join(SYSTEMS_DIR, sys, "SELECTORS.md");

    const records = readSelectors(sys);
    const expected = normalizeDate(renderCatalog(sys, records));

    let actual: string;
    try {
      actual = normalizeDate(readFileSync(catalogPath, "utf8"));
    } catch {
      assert.fail(
        `SELECTORS.md missing for ${sys} — run \`npm run selectors:catalog\` and commit.`,
      );
      return;
    }

    assert.doesNotMatch(actual, /src\/systems\//);
    assert.equal(
      actual,
      expected,
      `SELECTORS.md drift detected for ${sys} — run \`npm run selectors:catalog\` and commit the result.`,
    );
  }
});

test("a Windows Git checkout preserves LF in generated selector catalogs", () => {
  const catalogs = execFileSync("git", ["ls-files", "packages/systems/src/*/SELECTORS.md"], { encoding: "utf8" })
    .trim().split("\n");
  assert.equal(catalogs.length, 9);
  for (const path of catalogs) {
    const checkout = execFileSync("git", ["-c", "core.autocrlf=true", "cat-file", "--filters", ":" + path], { encoding: "utf8" });
    assert.doesNotMatch(checkout, /\r/, path);
  }
});

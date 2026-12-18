import { loadIndex } from "../../../../tooling/selectors/search.js";
import { test } from "vitest";
import assert from "node:assert/strict";
import {
  tokenize,
  scoreItem,
  rank,
  parseSelectorsMarkdown,
  type IndexedItem,
} from "../../../../tooling/selectors/search-lib.js";

test("tokenize lowercases and splits on non-word chars", () => {
  assert.deepEqual(tokenize("Comp Rate Code"), ["comp", "rate", "code"]);
  assert.deepEqual(tokenize("compRateCode-Input"), ["compratecode", "input"]);
  assert.deepEqual(tokenize("a b ce"), ["ce"]);
});

test("scoreItem weights title > tags > body", () => {
  const item: IndexedItem = {
    kind: "selector",
    system: "ucpath",
    title: "compRateCodeInput",
    body: "Returns the textbox labeled comp rate code in PayPath job-data grid.",
    tags: ["comp", "rate", "paypath"],
    ref: "packages/systems/src/ucpath/selectors.ts:120",
  };
  assert.equal(scoreItem(item, ["comp", "rate"]), 9);
});

test("rank returns top N descending", () => {
  const items: IndexedItem[] = [
    {
      kind: "selector",
      system: "ucpath",
      title: "compRateCodeInput",
      body: "Comp rate code textbox.",
      tags: ["comp", "rate"],
      ref: "a:1",
    },
    {
      kind: "selector",
      system: "ucpath",
      title: "personalDataTab",
      body: "Personal data tab.",
      tags: ["tab"],
      ref: "a:2",
    },
    {
      kind: "selector",
      system: "ucpath",
      title: "hourlyRateInput",
      body: "Hourly rate textbox.",
      tags: ["rate"],
      ref: "a:3",
    },
  ];
  const ranked = rank(items, "comp rate", 10);
  assert.deepEqual(ranked.map(({ item }) => item.title), ["compRateCodeInput", "hourlyRateInput"]);
  assert.equal(rank(items, "comp rate", 1).length, 1);
});

test("rank orders equal scores alphabetically", () => {
  const items: IndexedItem[] = ["beta", "alpha"].map(title => ({
    kind: "selector", system: "sys", title, body: "", tags: ["form"], ref: "",
  }));
  assert.deepEqual(rank(items, "form").map(({ item }) => item.title), ["alpha", "beta"]);
});

test("rank returns empty for empty query", () => {
  const items: IndexedItem[] = [
    { kind: "selector", system: "x", title: "y", body: "z", tags: [], ref: "" },
  ];
  assert.deepEqual(rank(items, "", 10), []);
});

test("parseSelectorsMarkdown extracts H2 sections with tags + source", () => {
  const md = `# ucpath catalog\n\nIntro text.\n\n## \`compRateCodeInput()\` — verified 2026-04-15\n\nComp rate textbox.\n\n**Tags:** comp, rate, paypath\n**Source:** [\`packages/systems/src/ucpath/selectors.ts:120\`](./selectors.ts#L120)\n\n## \`personalDataTab()\` — verified 2026-04-15\n\nPersonal data tab.\n\n**Tags:** tab\n`;
  const items = parseSelectorsMarkdown("ucpath", md);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "compRateCodeInput");
  assert.deepEqual(items[0].tags, ["comp", "rate", "paypath"]);
  assert.equal(items[0].ref, "packages/systems/src/ucpath/selectors.ts:120");
  assert.equal(items[1].title, "personalDataTab");
  assert.deepEqual(items[1].tags, ["tab"]);
});

test("search indexes all nine registries with unique names and source locations", () => {
  const entries = loadIndex();
  const minimumCounts = {
    crm: 14, i9: 41, kuali: 25, "new-kronos": 54, "old-kronos": 23,
    onbase: 28, servicenow: 11, sharepoint: 10, ucpath: 283,
  };
  for (const [system, count] of Object.entries(minimumCounts)) {
    const selectors = entries.filter(item => item.system === system);
    assert.ok(selectors.length >= count, system);
    assert.equal(new Set(selectors.map(item => item.title)).size, selectors.length, system);
    for (const item of selectors) {
      assert.equal(item.kind, "selector");
      assert.ok(item.ref.startsWith("packages/systems/src/" + system + "/selectors.ts:"), item.ref);
      assert.match(item.ref, /:\d+$/);
    }
  }
});

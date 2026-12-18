import { test } from "vitest";
import assert from "node:assert/strict";
import {
  ROW_VARIANTS,
  panelKindOf,
  rowExplanationOf,
  rowVariantOf,
  rowsForVariant,
  type RowVariant,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-catalog.js";
import { DEMO_ROWS } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-data.js";

const VARIANT_KEYS: RowVariant[] = [
  "person-run",
  "document-run",
  "review-run",
  "catalog-run",
  "packet-group",
  "roster-group",
  "person-member",
  "rejected-member",
];

function exampleRow(key: RowVariant) {
  const spec = ROW_VARIANTS.find((v) => v.key === key);
  assert.ok(spec, `no catalog spec for ${key}`);
  assert.ok(spec.exampleId, `catalog spec ${key} names no example row`);
  const row = DEMO_ROWS[spec.exampleId];
  assert.ok(row, `${key} names example row ${spec.exampleId}, which does not exist`);
  return row;
}

test("the catalog names all eight row variants and every one has a live example", () => {
  assert.deepEqual(
    ROW_VARIANTS.map((v) => v.key),
    VARIANT_KEYS,
  );
  for (const key of VARIANT_KEYS) {
    assert.equal(rowVariantOf(exampleRow(key)), key, `${key}'s example row does not derive back to ${key}`);
    assert.ok(rowsForVariant(key).length > 0, `no demo row renders as ${key}`);
  }
});

test("every row variant yields a complete explanation — all three sentences, none empty", () => {
  for (const key of VARIANT_KEYS) {
    const ex = rowExplanationOf(exampleRow(key));
    for (const [field, sentence] of Object.entries({ ...ex })) {
      assert.ok(sentence.trim().length > 0, `${key}.${field} is empty`);
      assert.ok(sentence.trim().length > 24, `${key}.${field} is too short to explain anything: ${sentence}`);
      assert.ok(sentence.trim().endsWith("."), `${key}.${field} is not a sentence: ${sentence}`);
    }
  }
});

test("every row variant reads DIFFERENTLY — no two shapes share an explanation", () => {
  const seen = new Map<string, RowVariant>();
  for (const key of VARIANT_KEYS) {
    const ex = rowExplanationOf(exampleRow(key));
    const whole = `${ex.doing}|${ex.panel}|${ex.why}`;
    const clash = seen.get(whole);
    assert.equal(clash, undefined, `${key} reads identically to ${clash}`);
    seen.set(whole, key);
  }
  assert.equal(seen.size, VARIANT_KEYS.length);
});

test("the four shapes an operator confuses each say something different about what they ARE", () => {
  const doing = [
    rowExplanationOf(exampleRow("review-run")).doing,
    rowExplanationOf(exampleRow("packet-group")).doing,
    rowExplanationOf(exampleRow("person-member")).doing,
    rowExplanationOf(exampleRow("person-run")).doing,
  ];
  assert.equal(new Set(doing).size, 4);
});

test("the panel sentence is derived from the PANEL KIND, so it matches what opening the row shows", () => {
  const byKind = new Map<string, string>();
  for (const key of VARIANT_KEYS) {
    const row = exampleRow(key);
    const kind = panelKindOf(row);
    const panel = rowExplanationOf(row).panel;
    const prior = byKind.get(kind);
    if (prior === undefined) byKind.set(kind, panel);
    else assert.equal(panel, prior, `two ${kind} panels are described differently`);
  }
  assert.deepEqual([...byKind.keys()].sort(), ["group", "member", "review", "run"]);
  assert.equal(new Set(byKind.values()).size, 4);
});

test("SCOPE changes the review row's reason: a standalone OCR run has nothing to approve", () => {
  const delegated = Object.values(DEMO_ROWS).find((r) => rowVariantOf(r) === "review-run" && Boolean(r.reviewOf));
  const standalone = Object.values(DEMO_ROWS).find((r) => rowVariantOf(r) === "review-run" && !r.reviewOf);
  assert.ok(delegated, "no delegated OCR review row in the corpus");
  assert.ok(standalone, "no standalone OCR review row in the corpus");

  const a = rowExplanationOf(delegated);
  const b = rowExplanationOf(standalone);
  assert.equal(a.doing, b.doing);
  assert.equal(a.panel, b.panel);
  assert.notEqual(a.why, b.why);
});

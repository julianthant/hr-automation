import { test } from "vitest";
import assert from "node:assert/strict";
import {
  DEMO_WORKFLOWS,
  DEMO_WORKFLOW_LIST,
  resolveMemberOutcome,
  type MemberOutcomeSpec,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-wire.js";
import { DEMO_ROWS, orderedMemberIds } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-data.js";

const I9 = DEMO_WORKFLOWS["i9-check"];
const PL = DEMO_WORKFLOWS["person-lookup"];

const I9_VOCABULARY: { key: string; label: string; tone: MemberOutcomeSpec["tone"] }[] = [
  { key: "found", label: "Found", tone: "quiet" },
  { key: "not-found", label: "Not found", tone: "danger" },
  { key: "unsure", label: "Unsure", tone: "warn" },
  { key: "incomplete", label: "Incomplete", tone: "warn" },
  { key: "not-searchable", label: "Not searchable", tone: "quiet" },
];

test("I-9 Check declares its member-outcome vocabulary, in the operator's words", () => {
  assert.deepEqual(
    (I9.memberOutcomes ?? []).map((o) => ({ key: o.key, label: o.label, tone: o.tone })),
    I9_VOCABULARY,
  );
});

const PL_VOCABULARY: { key: string; label: string; tone: MemberOutcomeSpec["tone"] }[] = [
  { key: "resolved", label: "Resolved", tone: "quiet" },
  { key: "separated", label: "Separated", tone: "warn" },
  { key: "not-found", label: "Not found", tone: "danger" },
  { key: "matched", label: "Matched", tone: "quiet" },
  { key: "no-match", label: "No match", tone: "danger" },
  { key: "ambiguous", label: "Ambiguous", tone: "warn" },
];

test("Person Lookup declares its member-outcome vocabulary, and `separated` is its own answer", () => {
  assert.deepEqual(
    (PL.memberOutcomes ?? []).map((o) => ({ key: o.key, label: o.label, tone: o.tone })),
    PL_VOCABULARY,
  );
  const separated = PL.memberOutcomes?.find((o) => o.key === "separated");
  assert.ok(separated);
  assert.equal(separated.label.split(" ").length, 1, "the inactive answer must be ONE word — it lives in a 104px column");
  assert.notEqual(separated.tone, "quiet", "an answer that blocks the packet may not be the quietest thing on the row");
});

test("no outcome label carries an id, a number or an ellipsis", () => {
  for (const w of DEMO_WORKFLOW_LIST) {
    for (const o of w.memberOutcomes ?? []) {
      assert.ok(!/\d/.test(o.label), `${w.id}/${o.key} puts a number in the outcome column: ${o.label}`);
      assert.ok(!o.label.includes("…"), `${w.id}/${o.key} is already truncated in the fixture: ${o.label}`);
    }
  }
});

test("every outcome is COLUMN-SIZED, and every one explains itself in a sentence", () => {
  for (const o of [...(I9.memberOutcomes ?? []), ...(PL.memberOutcomes ?? [])]) {
    assert.ok(o.label.split(" ").length <= 2, `"${o.label}" is too long for a column`);
    assert.ok(o.label.length <= 16, `"${o.label}" is too long for a column`);
    assert.ok(o.meaning.trim().length > 40, `${o.key} does not explain itself: ${o.meaning}`);
    assert.ok(o.meaning.trim().endsWith("."), `${o.key}'s meaning is not a sentence: ${o.meaning}`);
  }
});

test("the vocabulary is a WORKFLOW declaration, never a per-workflow special case", () => {
  const declaring = DEMO_WORKFLOW_LIST.filter((w) => w.memberOutcomes);
  assert.deepEqual(
    declaring.map((w) => w.id),
    ["person-lookup", "i9-check"],
  );
  const i9Keys = new Set((I9.memberOutcomes ?? []).map((o) => o.key));
  const plKeys = new Set((PL.memberOutcomes ?? []).map((o) => o.key));
  assert.ok(plKeys.has("separated") && !i9Keys.has("separated"));
  assert.ok(i9Keys.has("not-searchable") && !plKeys.has("not-searchable"));
  for (const w of DEMO_WORKFLOW_LIST) {
    if (w.id === "i9-check" || w.id === "person-lookup") continue;
    assert.equal(w.memberOutcomes, undefined, `${w.id} borrowed a vocabulary`);
  }
});

test("a person-lookup member answers with ONE word, and the EID stays in the EID column", () => {
  const members = [...orderedMemberIds("pl-summer"), ...orderedMemberIds("pl-verify")].map((id) => DEMO_ROWS[id]);
  assert.ok(members.length > 5, "the person-lookup fixtures shrank — this test needs their spread");

  const seen = new Set<string>();
  for (const m of members) {
    assert.ok(m.memberOutcomeSpec, `${m.id} is a finished lookup with no outcome`);
    seen.add(m.memberOutcomeSpec.key);
    if (m.eid && m.memberFact) {
      assert.ok(!m.memberFact.includes(m.eid), `${m.id}'s detail repeats its own EID: ${m.memberFact}`);
    }
  }
  assert.deepEqual([...seen].sort(), ["resolved", "separated"]);
});

test("every outcome key the CORPUS uses is one its own workflow declared", () => {
  for (const row of Object.values(DEMO_ROWS)) {
    if (!row.memberOutcomeSpec) continue;
    const declared = (row.workflow.memberOutcomes ?? []).map((o) => o.key);
    assert.ok(
      declared.includes(row.memberOutcomeSpec.key),
      `${row.id} answers "${row.memberOutcomeSpec.key}", which ${row.workflow.id} does not declare`,
    );
  }
});

test("an outcome key the workflow never declared FAILS LOUD", () => {
  assert.throws(
    () => resolveMemberOutcome(I9, "probably-fine"),
    /declares no member outcome "probably-fine"/,
    "an undeclared key must throw, not render as an empty cell",
  );
  assert.throws(
    () => resolveMemberOutcome(DEMO_WORKFLOWS["emergency-contact"], "found"),
    /declares no member outcome "found"/,
    "a workflow with no vocabulary must refuse a key, not borrow i9's",
  );
});

test("outcome and status are ORTHOGONAL on the real corpus", () => {
  const members = orderedMemberIds("i9-batch").map((id) => DEMO_ROWS[id]);
  assert.ok(members.length > 40, "the i9 roster fixture shrank — this test needs its spread");

  const byOutcome = new Map<string, Set<string>>();
  for (const m of members) {
    if (!m.memberOutcomeSpec) continue;
    const statuses = byOutcome.get(m.memberOutcomeSpec.key) ?? new Set<string>();
    statuses.add(m.status);
    byOutcome.set(m.memberOutcomeSpec.key, statuses);
  }

  assert.deepEqual([...byOutcome.keys()].sort(), I9_VOCABULARY.map((o) => o.key).sort());

  const notFound = members.filter((m) => m.memberOutcomeSpec?.key === "not-found");
  assert.ok(notFound.length > 0);
  const incomplete = members.filter((m) => m.memberOutcomeSpec?.key === "incomplete");
  assert.ok(incomplete.every((m) => m.status === "doneWarnings"));
});

test("a member that has not finished looking carries NO outcome", () => {
  const members = orderedMemberIds("i9-batch").map((id) => DEMO_ROWS[id]);
  const unfinished = members.filter((m) => m.status === "running" || m.status === "queued");
  assert.ok(unfinished.length > 0, "the fixture no longer holds a live member");
  for (const m of unfinished) {
    assert.equal(
      m.memberOutcomeSpec,
      undefined,
      `${m.id} is ${m.status} but claims it found "${m.memberOutcomeSpec?.label}"`,
    );
  }
});

test("where a vocabulary exists, the detail column carries DETAIL — never a second telling of the outcome", () => {
  const members = [...orderedMemberIds("i9-batch"), ...orderedMemberIds("pl-summer"), ...orderedMemberIds("pl-verify")].map(
    (id) => DEMO_ROWS[id],
  );
  const outcomeWords = new Set(
    [...I9_VOCABULARY, ...PL_VOCABULARY].flatMap((o) => o.label.toLowerCase().split(/\s+/)),
  );

  for (const m of members) {
    if (!m.memberOutcomeSpec || !m.memberFact) continue;
    assert.notEqual(
      m.memberFact.toLowerCase(),
      m.memberOutcomeSpec.label.toLowerCase(),
      `${m.id} repeats its own outcome in the detail column`,
    );
    for (const word of m.memberFact.toLowerCase().split(/[^a-z0-9]+/)) {
      if (word.length < 4) continue;
      assert.ok(
        !outcomeWords.has(word),
        `${m.id}'s detail "${m.memberFact}" borrows the outcome word "${word}" — say the other fact instead`,
      );
    }
  }
});

test("a workflow with no vocabulary keeps its members' free-text detail", () => {
  const members = orderedMemberIds("ec-packet").map((id) => DEMO_ROWS[id]);
  assert.ok(members.length > 0);
  for (const m of members) {
    assert.equal(m.memberOutcomeSpec, undefined);
    assert.ok(m.memberFact, `${m.id} has neither an outcome nor a detail — its column would be blank`);
  }
});

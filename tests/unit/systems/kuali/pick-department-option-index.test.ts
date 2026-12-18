import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { pickDepartmentOptionIndex } from "@hr-automation/systems/kuali/navigate";

describe("pickDepartmentOptionIndex", () => {
  const options = [
    "- - -",
    "000412 - Housing/Dining/Hospitality",
    "000414 - Bookstore",
    "000719 -  Supply Chain Services",
  ];

  it("matches an option with irregular internal whitespace (the double-space dept)", () => {
    assert.strictEqual(
      pickDepartmentOptionIndex(options, "Supply Chain Services"),
      3,
      "must resolve the double-space option that selectOption({label}) could not match",
    );
  });

  it("matches single-space options (the depts that already worked)", () => {
    assert.strictEqual(pickDepartmentOptionIndex(options, "Housing/Dining/Hospitality"), 1);
    assert.strictEqual(pickDepartmentOptionIndex(options, "Bookstore"), 2);
  });

  it("is case-insensitive and whitespace-insensitive on the needle", () => {
    assert.strictEqual(pickDepartmentOptionIndex(options, "  supply   chain   services "), 3);
    assert.strictEqual(pickDepartmentOptionIndex(options, "BOOKSTORE"), 2);
  });

  it("returns -1 when nothing matches", () => {
    assert.strictEqual(pickDepartmentOptionIndex(options, "Nonexistent Dept"), -1);
  });

  it("returns -1 for an empty/whitespace-only department (never selects the placeholder)", () => {
    assert.strictEqual(pickDepartmentOptionIndex(options, ""), -1);
    assert.strictEqual(pickDepartmentOptionIndex(options, "   "), -1);
  });

  it("skips the '- - -' placeholder row even if it would substring-match", () => {
    assert.strictEqual(pickDepartmentOptionIndex(["- - -", "100 - Real Dept"], "- - -"), -1);
  });

  it("returns the FIRST matching option when several contain the needle", () => {
    const dupes = ["- - -", "001 - Services East", "002 - Services West"];
    assert.strictEqual(pickDepartmentOptionIndex(dupes, "Services"), 1);
  });

  describe("tier 2 — UCPath division prefix the Kuali label lacks", () => {
    const opts = [
      "- - -",
      "000601 - Associated Students",
      "000777 - Campus Recreation",
      "000414 - Bookstore",
    ];

    it("matches 'VCSA-CL ASSOCIATED STUDENTS' to 'Associated Students'", () => {
      assert.strictEqual(pickDepartmentOptionIndex(opts, "VCSA-CL ASSOCIATED STUDENTS"), 1);
    });

    it("matches 'VCSA CAMPUS RECREATION' to 'Campus Recreation'", () => {
      assert.strictEqual(pickDepartmentOptionIndex(opts, "VCSA CAMPUS RECREATION"), 2);
    });

    it("prefers the LONGEST (most specific) option name when several are contained", () => {
      const o = ["- - -", "001 - Recreation", "002 - Campus Recreation Services"];
      assert.strictEqual(pickDepartmentOptionIndex(o, "VCSA CAMPUS RECREATION SERVICES"), 2);
    });

    it("does NOT match a short generic one-word option name (avoids mis-match)", () => {
      assert.strictEqual(
        pickDepartmentOptionIndex(["- - -", "001 - Aid"], "VCSA-CL FINANCIAL AID OFFICE"),
        -1,
      );
    });

    it("still returns -1 when no option name is contained in the description", () => {
      assert.strictEqual(pickDepartmentOptionIndex(opts, "VCSA-CL STUDENT HEALTH"), -1);
    });

    it("tier 1 still wins over tier 2 when the description is a full substring", () => {
      const o = ["- - -", "000414 - Bookstore", "000999 - Campus Bookstore Annex"];
      assert.strictEqual(pickDepartmentOptionIndex(o, "Bookstore"), 1);
    });
  });

  describe("tier 0 — UCPath dept ID matches the option's leading code", () => {
    const ecec = [
      "- - -",
      "000141 - Early Childhood Education Center",
      "000412 - Housing/Dining/Hospitality",
      "000414 - Bookstore",
    ];

    it("matches the ECEC case the name tiers miss ('EDU.' vs 'Education')", () => {
      assert.strictEqual(
        pickDepartmentOptionIndex(ecec, "EARLY CHILDHOOD EDU. CENTER", "000141"),
        1,
      );
    });

    it("the same case without a deptId still fails the name tiers (proves Tier 0 is what fixes it)", () => {
      assert.strictEqual(
        pickDepartmentOptionIndex(ecec, "EARLY CHILDHOOD EDU. CENTER"),
        -1,
      );
    });

    it("dept code match is padding-agnostic (UCPath '141' ↔ Kuali '000141')", () => {
      assert.strictEqual(pickDepartmentOptionIndex(ecec, "anything", "141"), 1);
    });

    it("wins over the name tiers even when a different option would name-match", () => {
      const o = ["- - -", "000141 - Early Childhood Education Center", "000414 - Bookstore"];
      assert.strictEqual(pickDepartmentOptionIndex(o, "Bookstore", "000141"), 1);
    });

    it("falls back to the name tiers when the deptId has no matching option code", () => {
      assert.strictEqual(pickDepartmentOptionIndex(ecec, "Bookstore", "999999"), 3);
    });

    it("ignores an empty/whitespace deptId and uses the name tiers", () => {
      assert.strictEqual(pickDepartmentOptionIndex(ecec, "Bookstore", "  "), 3);
    });
  });
});

import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  classifyPersonSearchSignal,
  personSearchCriteriaSufficient,
} from "@hr-automation/systems/ucpath/navigate";

describe("classifyPersonSearchSignal", () => {
  it("results-grid → rehire (found, not ambiguous)", () => {
    assert.deepEqual(classifyPersonSearchSignal("results-grid"), {
      found: true,
      ambiguous: false,
    });
  });

  it("duplicate-dialog → new hire (not found, not ambiguous)", () => {
    assert.deepEqual(classifyPersonSearchSignal("duplicate-dialog"), {
      found: false,
      ambiguous: false,
    });
  });

  it("none → not found + AMBIGUOUS (caller must fail loud, not guess)", () => {
    assert.deepEqual(classifyPersonSearchSignal("none"), {
      found: false,
      ambiguous: true,
    });
  });
});

describe("personSearchCriteriaSufficient", () => {
  it("SSN present, no DOB → searchable", () => {
    assert.equal(personSearchCriteriaSufficient("123456789", ""), true);
  });

  it("DOB present, no SSN → searchable (international student, no SSN)", () => {
    assert.equal(personSearchCriteriaSufficient("", "01/15/2000"), true);
  });

  it("both present → searchable", () => {
    assert.equal(personSearchCriteriaSufficient("123456789", "01/15/2000"), true);
  });

  it("neither present → NOT searchable (the juzaw case → fail loud)", () => {
    assert.equal(personSearchCriteriaSufficient("", ""), false);
  });

  it("whitespace-only values count as absent", () => {
    assert.equal(personSearchCriteriaSufficient("   ", "  "), false);
  });
});

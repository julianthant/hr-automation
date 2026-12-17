import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  buildOperatorSubject,
  operatorSubjectData,
  resolveOperatorSubjectFromData,
} from "@hr-automation/domain/operator-subject";
import { getAll } from "@hr-automation/runtime/kernel/registry";
import "@hr-automation/workflows/onboarding";
import "@hr-automation/workflows/separations";
import "@hr-automation/workflows/old-kronos-reports";
import "@hr-automation/workflows/work-study";
import "@hr-automation/workflows/emergency-contact";
import "@hr-automation/workflows/person-lookup";
import "@hr-automation/workflows/oath-signature";
import "@hr-automation/workflows/oath-upload";
import "@hr-automation/workflows/ocr";
import "@hr-automation/workflows/sharepoint-download";

describe("operator subject", () => {
  it("builds a person subject with normalized name", () => {
    assert.deepEqual(buildOperatorSubject({ kind: "person", value: "zaw, hein thant" }), {
      kind: "person",
      label: "Zaw, Hein Thant",
    });
  });

  it("builds an EID subject with an EID prefix", () => {
    assert.deepEqual(buildOperatorSubject({ kind: "eid", value: "00123456" }), {
      kind: "eid",
      label: "EID 00123456",
    });
  });

  it("serializes subject fields into tracker data", () => {
    assert.deepEqual(operatorSubjectData({ kind: "document", label: "Separation 3930" }), {
      __subject: "Separation 3930",
      __subjectKind: "document",
    });
  });

  it("resolves subject from tracker data before falling back to id", () => {
    assert.equal(resolveOperatorSubjectFromData({ __subject: "EID 00123456" }, "raw-id"), "EID 00123456");
    assert.equal(resolveOperatorSubjectFromData({}, "raw-id"), "raw-id");
  });
});

describe("registered workflow subject coverage", () => {
  it("declares operator subjects for every current workflow", () => {
    const required = new Set([
      "onboarding",
      "separations",
      "kronos-reports",
      "work-study",
      "emergency-contact",
      "person-lookup",
      "oath-signature",
      "oath-upload",
      "ocr",
      "sharepoint-download",
    ]);
    const missing = getAll()
      .filter((metadata) => required.has(metadata.name))
      .filter((metadata) => !metadata.hasOperatorSubject)
      .map((metadata) => metadata.name)
      .sort();
    assert.deepEqual(missing, []);
  });
});

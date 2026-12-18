import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { emergencyContactOcrFormSpec, PermissiveRecordSchema } from "@hr-automation/workflows/forms/emergency-contact";
import type { RosterRow } from "@hr-automation/domain/matching/match";

function makeRecord(name: string) {
  return {
    formKind: "emergency-contact" as const,
    sourcePage: 1,
    employee: { name, employeeId: "" },
    emergencyContact: {
      name: "Jane Contact",
      relationship: "Spouse",
      primary: true as const,
      sameAddressAsEmployee: true as const,
      address: null,
    },
    notes: [],
    documentType: "expected" as const,
    originallyMissing: [],
  };
}

function rosterRow(name: string, eid: string): RosterRow {
  return { eid, name };
}

describe("PermissiveRecordSchema — OCR-pass permissive EC schema", () => {
  it("parses a fully-filled EC record", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 1,
      employee: { name: "Alex Johnson", employeeId: "10123456" },
      emergencyContact: {
        name: "Pat Johnson",
        relationship: "Spouse",
        primary: true,
        sameAddressAsEmployee: false,
        address: { street: "456 Oak Ave", city: "La Jolla", state: "CA", zip: "92037" },
        cellPhone: "(858) 555-0001",
      },
      notes: [],
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(parsed.success, `parse should succeed, got: ${JSON.stringify(!parsed.success && parsed.error.issues)}`);
    assert.equal(parsed.data.employee.employeeId, "10123456");
    assert.equal(parsed.data.emergencyContact.name, "Pat Johnson");
    assert.equal(parsed.data.emergencyContact.relationship, "Spouse");
    assert.equal(parsed.data.emergencyContact.sameAddressAsEmployee, false);
  });

  it("parses when sameAddressAsEmployee is OMITTED (the root-cause field) — defaults to true when no address", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 2,
      employee: { name: "Jordan Lee", employeeId: "10234567" },
      emergencyContact: {
        name: "Robin Lee",
        relationship: "Parent",
        cellPhone: "(619) 555-0002",
      },
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(
      parsed.success,
      `EC record with omitted sameAddressAsEmployee must parse — got: ${JSON.stringify(!parsed.success && parsed.error.issues)}`,
    );
    assert.equal(parsed.data.emergencyContact.sameAddressAsEmployee, true);
    assert.equal(parsed.data.emergencyContact.address, null);
  });

  it("parses when relationship is null/omitted (partially-filled form)", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 3,
      employee: { name: "Sam Rivera", employeeId: "10345678" },
      emergencyContact: {
        name: "Chris Rivera",
        relationship: null,
        cellPhone: "(760) 555-0003",
      },
      documentType: "expected",
      originallyMissing: ["emergencyContact.relationship"],
    });
    assert.ok(
      parsed.success,
      `EC record with null relationship must parse — got: ${JSON.stringify(!parsed.success && parsed.error.issues)}`,
    );
    assert.equal(parsed.data.emergencyContact.relationship, null);
  });

  it("parses when contact name is null (partially-filled form)", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 4,
      employee: { name: "Casey Kim", employeeId: "10456789" },
      emergencyContact: {
        name: null,
        relationship: "Friend",
      },
      documentType: "expected",
      originallyMissing: ["emergencyContact.name"],
    });
    assert.ok(
      parsed.success,
      `EC record with null contact name must parse — got: ${JSON.stringify(!parsed.success && parsed.error.issues)}`,
    );
    assert.equal(parsed.data.emergencyContact.name, null);
  });

  it("infers sameAddressAsEmployee=false when a contact address is provided and sameAddressAsEmployee is omitted", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 5,
      employee: { name: "Taylor Nguyen", employeeId: "10567890" },
      emergencyContact: {
        name: "Morgan Nguyen",
        relationship: "Sibling",
        address: { street: "789 Pine Rd", city: "Chula Vista", state: "CA", zip: "91910" },
      },
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(parsed.success, `parse should succeed, got: ${JSON.stringify(!parsed.success && parsed.error.issues)}`);
    assert.equal(parsed.data.emergencyContact.sameAddressAsEmployee, false);
    assert.ok(parsed.data.emergencyContact.address != null, "address should be present");
  });

  it("coerces a STRING contact address into { street } instead of dropping the record (VL-003)", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 6,
      employee: { name: privateValue("name:3f232cea919470c6"), employeeId: "10678901" },
      emergencyContact: {
        name: "Kelly Wu",
        relationship: "Sibling",
        address: "123 Main St, San Diego, CA 92122",
        cellPhone: "(858) 555-0006",
      },
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(
      parsed.success,
      `EC record with a STRING address must parse — got: ${JSON.stringify(!parsed.success && parsed.error.issues)}`,
    );
    assert.equal(parsed.data.emergencyContact.sameAddressAsEmployee, false);
    assert.equal(parsed.data.emergencyContact.address?.street, "123 Main St, San Diego, CA 92122");
  });

  it("coerces a STRING employee homeAddress into { street } (VL-003)", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 7,
      employee: { name: privateValue("name:849928ddd9413640"), employeeId: "10789012", homeAddress: "456 Elm Ave, La Jolla, CA 92037" },
      emergencyContact: { name: "Pat Sanchez", relationship: "Parent" },
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(
      parsed.success,
      `EC record with a STRING employee homeAddress must parse — got: ${JSON.stringify(!parsed.success && parsed.error.issues)}`,
    );
    assert.equal(parsed.data.employee.homeAddress?.street, "456 Elm Ave, La Jolla, CA 92037");
  });

  it("infers sameAddressAsEmployee=false when contact address differs from employee (international)", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 8,
      employee: {
        name: privateValue("name:aa1c106321e78164"),
        employeeId: privateValue("id:17f5934d6070e132"),
        homeAddress: { street: "3869 Miramar St", city: "La Jolla", state: "CA", zip: "92092" },
      },
      emergencyContact: {
        name: "LiLun Dong",
        relationship: "Parent",
        address: { street: "Hefei, Anhui, China", country: "CN" },
        cellPhone: "+86 13349115055",
      },
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(parsed.success, `parse should succeed: ${JSON.stringify(!parsed.success && parsed.error.issues)}`);
    assert.equal(parsed.data.emergencyContact.sameAddressAsEmployee, false);
    assert.equal(parsed.data.emergencyContact.address?.street, "Hefei, Anhui, China");
    assert.equal(parsed.data.emergencyContact.address?.country, "CN");
  });

  it("approveTo.deriveInput: produces an EmergencyContactRecord-compatible shape from a permissive record", () => {
    const approveTo = emergencyContactOcrFormSpec.approveTo;
    assert.ok(approveTo, "approveTo must be defined");
    const input = approveTo.deriveInput({
      sourcePage: 1,
      formKind: "emergency-contact",
      employee: { name: "Alex Johnson", employeeId: "10123456" },
      emergencyContact: {
        name: "Pat Johnson",
        relationship: "Spouse",
        primary: true,
        sameAddressAsEmployee: true,
        address: null,
        cellPhone: "(858) 555-0001",
      },
      notes: [],
      documentType: "expected",
      originallyMissing: [],
      matchState: "matched",
      matchSource: "form",
      matchConfidence: 1.0,
      selected: true,
      warnings: [],
    }, { sessionId: "sess", runId: "run1" });
    assert.equal(input.employee.employeeId, "10123456");
    assert.equal(input.emergencyContact.name, "Pat Johnson");
  });
});

describe("PermissiveRecordSchema — formKind enum (EC run classifying non-EC pages)", () => {
  it("defaults formKind to 'emergency-contact' when omitted", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 1,
      employee: { name: "Alex Johnson", employeeId: "10123456" },
      emergencyContact: { name: "Pat Johnson", relationship: "Spouse", primary: true },
      notes: [],
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(parsed.success, `parse should succeed: ${JSON.stringify(!parsed.success && parsed.error.issues)}`);
    assert.equal(parsed.data.formKind, "emergency-contact");
  });

  it("accepts formKind 'oath' (oath page inside an EC run)", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 2,
      formKind: "oath",
      employee: { name: null, employeeId: null },
      emergencyContact: { name: null, relationship: null, primary: true },
      notes: [],
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(parsed.success, `oath formKind must be valid in EC schema: ${JSON.stringify(!parsed.success && parsed.error.issues)}`);
    assert.equal(parsed.data.formKind, "oath");
  });

  it("accepts formKind 'unknown' (blank page inside an EC run)", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 3,
      formKind: "unknown",
      employee: { name: null, employeeId: null },
      emergencyContact: { name: null, relationship: null, primary: true },
      notes: [],
      documentType: "unknown",
      originallyMissing: [],
    });
    assert.ok(parsed.success, `unknown formKind must be valid in EC schema: ${JSON.stringify(!parsed.success && parsed.error.issues)}`);
    assert.equal(parsed.data.formKind, "unknown");
  });

  it("coerces an unrecognized formKind string to 'emergency-contact' instead of dropping the record", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 5,
      formKind: "unrecognized-label",
      employee: { name: "Alex Johnson", employeeId: "10123456" },
      emergencyContact: { name: "Pat Johnson", relationship: "Spouse", primary: true },
      notes: [],
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(parsed.success, `record with an unrecognized formKind must survive validation: ${JSON.stringify(!parsed.success && parsed.error.issues)}`);
    assert.equal(parsed.data.formKind, "emergency-contact");
    assert.equal(parsed.data.employee.name, "Alex Johnson");
  });

  it("accepts null cross-form fields on a wrong-form page (oath/unknown inside an EC run)", () => {
    const parsed = PermissiveRecordSchema.safeParse({
      sourcePage: 4,
      formKind: "oath",
      employee: null,
      emergencyContact: null,
      notes: [],
      documentType: "expected",
      originallyMissing: [],
    });
    assert.ok(
      parsed.success,
      `wrong-form EC record with nulled employee/emergencyContact must parse — got: ${JSON.stringify(!parsed.success && parsed.error.issues)}`,
    );
    assert.equal(parsed.data.formKind, "oath");
    assert.equal(parsed.data.employee.employeeId, "");
    assert.equal(parsed.data.employee.name, undefined);
    assert.equal(parsed.data.emergencyContact.name, undefined);
    assert.equal(parsed.data.emergencyContact.sameAddressAsEmployee, true);
  });
});

describe("emergencyContactOcrFormSpec.approveTo.canFanOut", () => {
  const canFanOut = emergencyContactOcrFormSpec.approveTo!.canFanOut!;

  it("returns true for a properly classified EC record", () => {
    assert.equal(
      canFanOut({
        formKind: "emergency-contact",
        sourcePage: 1,
        employee: { name: "Alex Johnson", employeeId: "10123456" },
        emergencyContact: { name: "Pat Johnson", relationship: "Spouse", primary: true, sameAddressAsEmployee: true, address: null },
        notes: [],
        documentType: "expected",
        originallyMissing: [],
        matchState: "matched",
        selected: true,
        warnings: [],
      }),
      true,
    );
  });

  it("returns false for a record classified as 'oath' (oath page inside EC run)", () => {
    assert.equal(
      canFanOut({
        formKind: "oath",
        sourcePage: 2,
        employee: { name: null, employeeId: "" },
        emergencyContact: { name: null, relationship: null, primary: true, sameAddressAsEmployee: true, address: null },
        notes: [],
        documentType: "expected",
        originallyMissing: [],
        matchState: "extracted",
        selected: true,
        warnings: [],
      }),
      false,
      "oath-classified record must not fan out as an EC row",
    );
  });

  it("returns false for a record classified as 'unknown'", () => {
    assert.equal(
      canFanOut({
        formKind: "unknown",
        sourcePage: 3,
        employee: { name: null, employeeId: "" },
        emergencyContact: { name: null, relationship: null, primary: true, sameAddressAsEmployee: true, address: null },
        notes: [],
        documentType: "unknown",
        originallyMissing: [],
        matchState: "extracted",
        selected: true,
        warnings: [],
      }),
      false,
      "unknown-classified record must not fan out as an EC row",
    );
  });

  it("returns false for an EC record with a BLANK EID (F12 — guaranteed nav failure)", () => {
    assert.equal(
      canFanOut({
        formKind: "emergency-contact",
        sourcePage: 4,
        employee: { name: "Alex Johnson", employeeId: "" },
        emergencyContact: { name: "Pat Johnson", relationship: "Spouse", primary: true, sameAddressAsEmployee: true, address: null },
        notes: [],
        documentType: "expected",
        originallyMissing: [],
        matchState: "unresolved",
        selected: true,
        warnings: [],
      }),
      false,
      "an EC record with no employee EID must not fan out — the daemon navigates by EID",
    );
  });

  it("returns false for an EC record with a too-short EID", () => {
    assert.equal(
      canFanOut({
        formKind: "emergency-contact",
        sourcePage: 5,
        employee: { name: "Alex Johnson", employeeId: "123" },
        emergencyContact: { name: "Pat Johnson", relationship: "Spouse", primary: true, sameAddressAsEmployee: true, address: null },
        notes: [],
        documentType: "expected",
        originallyMissing: [],
        matchState: "matched",
        selected: true,
        warnings: [],
      }),
      false,
      "a sub-5-digit EID is not a valid UCPath nav key",
    );
  });

  it("returns true for an inactive employee with a valid EID + selected (submittable — operator decision 2026-07-27)", () => {
    assert.equal(
      canFanOut({
        formKind: "emergency-contact",
        sourcePage: 6,
        employee: { name: "Alex Johnson", employeeId: "10123456" },
        emergencyContact: { name: "Pat Johnson", relationship: "Spouse", primary: true, sameAddressAsEmployee: true, address: null },
        notes: [],
        documentType: "expected",
        originallyMissing: [],
        matchState: "matched",
        selected: true,
        warnings: [],
        verification: {
          state: "inactive",
          hrStatus: "Terminated",
          screenshotFilename: "x.png",
          checkedAt: "2026-07-17T00:00:00.000Z",
        },
      }),
      true,
      "inactive employees fan out — verification is a signal, not a gate",
    );
  });
});

describe("emergencyContactOcrFormSpec.matchRecord auto-accept floor", () => {
  it("auto-accepts exact single candidate (score 1.0 ≥ ROSTER_AUTO_ACCEPT)", async () => {
    const result = await emergencyContactOcrFormSpec.matchRecord({
      record: makeRecord("John Doe"),
      roster: [rosterRow("John Doe", privateValue("id:dfa73f9264a72c07"))],
    });
    assert.equal(result.matchState, "matched");
    assert.equal(result.employee.employeeId, privateValue("id:dfa73f9264a72c07"));
  });

  it("auto-accepts token-set single candidate (score 0.9 ≥ ROSTER_AUTO_ACCEPT)", async () => {
    const result = await emergencyContactOcrFormSpec.matchRecord({
      record: makeRecord("John Michael Doe"),
      roster: [rosterRow("John Doe", "10000002")],
    });
    assert.equal(result.matchState, "matched");
    assert.equal(result.employee.employeeId, "10000002");
  });

  it("does NOT auto-accept single fuzzy candidate below ROSTER_AUTO_ACCEPT (score 0.7)", async () => {
    const result = await emergencyContactOcrFormSpec.matchRecord({
      record: makeRecord("John Smyth"),
      roster: [rosterRow("John Smith", "10000003")],
    });
    assert.equal(result.matchState, "lookup-pending");
    assert.equal(result.employee.employeeId, "");
  });
});

describe("EC OCR prompt — vision extraction guidance", () => {
  it("requires digit-accurate UCPath EIDs and full EC section extraction", () => {
    const prompt = emergencyContactOcrFormSpec.prompt;
    assert.match(prompt, /digit-by-digit/i);
    assert.match(prompt, /"10000099" when the form says "10000089"/);
    assert.match(prompt, /"10000088" when the form says "10000038"/);
    assert.match(prompt, /Emergency section/i);
    assert.match(prompt, /Contact address field contains email/i);
    assert.match(prompt, /0918|mailstop|Apt/i);
  });
});

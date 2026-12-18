import { privateValue } from "@hr-automation/platform/private-data";
import { test } from "vitest";
import assert from "node:assert";
import {
  oathOcrFormSpec,
  type OathPreviewRecord,
  normalizeOathDate,
  buildOathSignerInputFromApprovedRecord,
} from "@hr-automation/workflows/forms/oath";
import type { RosterRow } from "@hr-automation/contracts/ocr/form";

const roster: RosterRow[] = [
  { eid: privateValue("id:dfa73f9264a72c07"), name: "Liam Kustenbauder" },
  { eid: "10000002", name: "Akitsugu Uchida" },
  { eid: "10000003", name: "Sarah Chen" },
];

test("oath OCR prompt requires scanning top margin for standalone handwritten EIDs", () => {
  assert.match(oathOcrFormSpec.prompt, /top (?:page )?margin/i);
  assert.match(oathOcrFormSpec.prompt, /standalone handwritten/i);
  assert.match(oathOcrFormSpec.prompt, /above the form header/i);
});

test("matchRecord: signed row with high-confidence roster name → matched", async () => {
  const ocr = {
    formKind: "oath" as const,
    sourcePage: 1, rowIndex: 0,
    printedName: "Liam Kustenbauder",
    employeeSigned: true, officerSigned: true,
    dateSigned: "05/01/2026",
    notes: [], documentType: "expected" as const, originallyMissing: [],
  };
  const preview = await oathOcrFormSpec.matchRecord({ record: ocr, roster });
  assert.equal(preview.matchState, "matched");
  assert.equal(preview.employeeId, privateValue("id:dfa73f9264a72c07"));
  assert.equal(preview.selected, true);
  assert.equal(preview.matchSource, "roster");
});

test("matchRecord: signed row with one fuzzy roster candidate → matched before active-check", async () => {
  const ocr = {
    formKind: "oath" as const,
    sourcePage: 1, rowIndex: 0,
    printedName: "Sarah Chenn",
    employeeSigned: true, officerSigned: true,
    dateSigned: "05/01/2026",
    notes: [], documentType: "expected" as const, originallyMissing: [],
  };
  const preview = await oathOcrFormSpec.matchRecord({ record: ocr, roster });
  assert.equal(preview.matchState, "matched");
  assert.equal(preview.employeeId, "10000003");
  assert.equal(preview.matchSource, "roster");
  assert.match(preview.warnings.join(" "), /single roster candidate/i);
});

test("matchRecord: unsigned row → extracted, deselected, no employeeId", async () => {
  const ocr = {
    formKind: "oath" as const,
    sourcePage: 1, rowIndex: 1,
    printedName: "Some Person",
    employeeSigned: false, officerSigned: null,
    dateSigned: null,
    notes: [], documentType: "expected" as const, originallyMissing: [],
  };
  const preview = await oathOcrFormSpec.matchRecord({ record: ocr, roster });
  assert.equal(preview.matchState, "extracted");
  assert.equal(preview.employeeId, "");
  assert.equal(preview.selected, false);
});

test("matchRecord: signed row with no roster match → lookup-pending", async () => {
  const ocr = {
    formKind: "oath" as const,
    sourcePage: 1, rowIndex: 2,
    printedName: "Unknown Person Notroster",
    employeeSigned: true, officerSigned: true,
    dateSigned: "05/01/2026",
    notes: [], documentType: "expected" as const, originallyMissing: [],
  };
  const preview = await oathOcrFormSpec.matchRecord({ record: ocr, roster });
  assert.equal(preview.matchState, "lookup-pending");
  assert.equal(preview.employeeId, "");
});

test("matchRecord: high OCR name confidence skips roster LLM disambiguation", async () => {
  const ocr = {
    formKind: "oath" as const,
    sourcePage: 1, rowIndex: 0,
    printedName: privateValue("name:298daf76b5d5a357"),
    confidence: 0.94,
    employeeSigned: true, officerSigned: true,
    dateSigned: "05/01/2026",
    notes: [], documentType: "expected" as const, originallyMissing: [],
  };
  const preview = await oathOcrFormSpec.matchRecord({
    record: ocr,
    roster: [
      { eid: "10000010", name: "Brooks Lake, Jordan" },
      { eid: "10000011", name: "Brooks, Jordan D" },
    ],
  });
  assert.equal(preview.matchState, "lookup-pending");
  assert.equal(preview.matchSource, "manual");
  assert.equal(preview.employeeId, "");
  assert.match(preview.warnings.join(" "), /high OCR name confidence/i);
});

test("matchRecord: low OCR name confidence keeps roster LLM disambiguation path", async () => {
  const ocr = {
    formKind: "oath" as const,
    sourcePage: 1, rowIndex: 0,
    printedName: privateValue("name:298daf76b5d5a357"),
    confidence: 0.42,
    employeeSigned: true, officerSigned: true,
    dateSigned: "05/01/2026",
    notes: [], documentType: "expected" as const, originallyMissing: [],
  };
  const preview = await oathOcrFormSpec.matchRecord({
    record: ocr,
    roster: [
      { eid: "10000010", name: "Brooks Lake, Jordan" },
      { eid: "10000011", name: "Brooks, Jordan D" },
    ],
  });
  assert.equal(preview.matchState, "lookup-pending");
  assert.notEqual(preview.matchSource, "manual");
  assert.ok((preview.rosterCandidates?.length ?? 0) > 0);
});

function preview(values: Partial<OathPreviewRecord>): OathPreviewRecord {
  return {
    formKind: "oath", sourcePage: 1, dateSigned: null, employeeId: "",
    notes: [], originallyMissing: [], documentType: "expected",
    matchState: "extracted", selected: true, warnings: [],
    ...values,
  };
}

test("needsLookup: lookup-pending → 'name'", async () => {
  const r = preview({ matchState: "lookup-pending", employeeId: "" });
  assert.equal(oathOcrFormSpec.needsLookup(r), "name");
});

test("needsLookup: matched with eid but no roster source → 'verify'", async () => {
  const r = preview({ matchState: "matched", employeeId: privateValue("id:dfa73f9264a72c07"), matchSource: "llm" });
  assert.equal(oathOcrFormSpec.needsLookup(r), "verify");
});

test("needsLookup: matched via roster → null", async () => {
  const r = preview({ matchState: "matched", employeeId: privateValue("id:dfa73f9264a72c07"), matchSource: "roster" });
  assert.equal(oathOcrFormSpec.needsLookup(r), null);
});

test("needsLookup: matched via form-eid → null", async () => {
  const r = preview({ matchState: "matched", employeeId: privateValue("id:dfa73f9264a72c07"), matchSource: "form-eid" });
  assert.equal(oathOcrFormSpec.needsLookup(r), null);
});

test("needsLookup: extracted (unsigned) → null", async () => {
  const r = preview({ matchState: "extracted", employeeId: "" });
  assert.equal(oathOcrFormSpec.needsLookup(r), null);
});

test("needsLookup: resolved with eid → null (already done)", async () => {
  const r = preview({ matchState: "resolved", employeeId: privateValue("id:dfa73f9264a72c07") });
  assert.equal(oathOcrFormSpec.needsLookup(r), null);
});

test("carryForwardKey normalizes name", async () => {
  const r1 = preview({ printedName: "  Liam Kustenbauder  " });
  const r2 = preview({ printedName: "liam kustenbauder" });
  assert.equal(oathOcrFormSpec.carryForwardKey(r1), oathOcrFormSpec.carryForwardKey(r2));
});

test("applyCarryForward inherits resolved EID + verification + selection", async () => {
  const v1 = preview({
    employeeId: privateValue("id:dfa73f9264a72c07"),
    matchState: "resolved" as const,
    matchSource: "eid-lookup" as const,
    selected: true,
    verification: { state: "verified", hrStatus: "Active", department: "HDH", screenshotFilename: "x.png", checkedAt: "2026-05-01T00:00:00Z" },
    forceResearch: false,
  });
  const v2 = preview({
    employeeId: "",
    matchState: "lookup-pending" as const,
    selected: true,
  });
  const merged = oathOcrFormSpec.applyCarryForward({ v2, v1 });
  assert.equal(merged.employeeId, privateValue("id:dfa73f9264a72c07"));
  assert.equal(merged.matchState, "resolved");
  assert.equal(merged.matchSource, "eid-lookup");
  assert.deepEqual(merged.verification?.state, "verified");
});

test("oath OCR form spec fans out to BOTH oath-signature (per-record) and oath-upload (per-document)", () => {
  assert.equal(oathOcrFormSpec.approveTo?.workflow, "oath-signature");
  assert.equal(typeof oathOcrFormSpec.approveTo?.canFanOut, "function");
  assert.equal(oathOcrFormSpec.approveDocumentTo?.workflow, "oath-upload");
  assert.equal(
    oathOcrFormSpec.approveTo!.canFanOut!({ selected: true, employeeId: privateValue("id:dfa73f9264a72c07") } as never),
    true,
  );
  assert.equal(
    oathOcrFormSpec.approveTo!.canFanOut!({ selected: true, employeeId: "" } as never),
    false,
  );
});

test("buildOathSignerInputFromApprovedRecord: matched selected record → signer input", () => {
  const input = buildOathSignerInputFromApprovedRecord({
    selected: true,
    employeeId: privateValue("id:dfa73f9264a72c07"),
    printedName: privateValue("name:17a6fb0c3906628f"),
    dateSigned: "05/01/2026",
  });
  assert.deepEqual(input, {
    emplId: privateValue("id:dfa73f9264a72c07"),
    name: privateValue("name:17a6fb0c3906628f"),
    date: "05/01/2026",
  });
});

test("buildOathSignerInputFromApprovedRecord normalizes OCR uppercase names for queue display", () => {
  const comma = buildOathSignerInputFromApprovedRecord({
    selected: true,
    employeeId: privateValue("id:dfa73f9264a72c07"),
    printedName: "ABUTIN, JASON, L",
    dateSigned: "05/01/2026",
  });
  const natural = buildOathSignerInputFromApprovedRecord({
    selected: true,
    employeeId: "10000002",
    printedName: "CORREA DINORA",
    dateSigned: "05/15/2003",
  });

  assert.equal(comma?.name, "Abutin, Jason, L");
  assert.equal(natural?.name, "Correa Dinora");
});

test("normalizeOathDate: handwritten formats coerce to MM/DD/YYYY", () => {
  assert.equal(normalizeOathDate("4-23-26"), "04/23/2026");
  assert.equal(normalizeOathDate("12-9-25"), "12/09/2025");
  assert.equal(normalizeOathDate("4/23/2026"), "04/23/2026");
  assert.equal(normalizeOathDate("04/23/2026"), "04/23/2026");
  assert.equal(normalizeOathDate("4/23/26"), "04/23/2026");
  assert.equal(normalizeOathDate("01/01/2027"), "01/01/2027");
  assert.equal(normalizeOathDate("  4/23/2026  "), "04/23/2026");
});

test("normalizeOathDate: invalid or absent input returns null", () => {
  assert.equal(normalizeOathDate(null), null);
  assert.equal(normalizeOathDate(""), null);
  assert.equal(normalizeOathDate("   "), null);
  assert.equal(normalizeOathDate("next tuesday"), null);
  assert.equal(normalizeOathDate("13/05/2026"), null);
  assert.equal(normalizeOathDate("4/32/2026"), null);
  assert.equal(normalizeOathDate("4-23/2026"), "04/23/2026");
  assert.equal(normalizeOathDate("4-23-2026-extra"), null);
});

test("buildOathSignerInputFromApprovedRecord normalizes 2-digit-year handwritten dateSigned", () => {
  const input = buildOathSignerInputFromApprovedRecord({
    selected: true,
    employeeId: privateValue("id:dfa73f9264a72c07"),
    dateSigned: "4-23-26",
  });
  assert.equal(input?.emplId, privateValue("id:dfa73f9264a72c07"));
  assert.equal(input?.date, "04/23/2026");
});

test("buildOathSignerInputFromApprovedRecord drops unparseable date", () => {
  const input = buildOathSignerInputFromApprovedRecord({
    selected: true,
    employeeId: privateValue("id:dfa73f9264a72c07"),
    dateSigned: "next tuesday",
  });
  assert.equal(input?.emplId, privateValue("id:dfa73f9264a72c07"));
  assert.equal(input?.date, undefined);
});

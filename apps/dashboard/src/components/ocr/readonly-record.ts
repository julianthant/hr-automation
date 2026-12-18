import type {
  OathPreviewRecord,
  PreviewRecord,
  Verification,
  VerifyCheck,
  VerifyPreviewRecord,
} from "./types";

function nonEmpty(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length === 0 ? null : t;
}

export function isOathShapedRecord(
  record: OathPreviewRecord | PreviewRecord,
): record is OathPreviewRecord {
  return "printedName" in record || "employeeId" in record;
}

function activeStatusValue(verification: Verification | undefined): string | null {
  if (!verification) return null;
  switch (verification.state) {
    case "verified":
      return nonEmpty(verification.hrStatus) ?? "Active";
    case "inactive":
      return nonEmpty(verification.hrStatus) ?? "Inactive";
    case "non-hdh":
      return nonEmpty(verification.hrStatus) ?? "Non-HDH";
    default:
      return null;
  }
}

function valueCheck(
  key: string,
  label: string,
  value: string | null,
  source: "paper" | "ucpath",
): VerifyCheck {
  if (value === null) {
    return { key, label, onPaper: false, paperValue: null, foundValue: null, source, status: "missing" };
  }
  return source === "paper"
    ? { key, label, onPaper: true, paperValue: value, foundValue: null, source, status: "present" }
    : { key, label, onPaper: false, paperValue: null, foundValue: value, source, status: "found" };
}

function boolCheck(key: string, label: string, yes: boolean): VerifyCheck {
  return yes
    ? { key, label, onPaper: true, paperValue: "Yes", foundValue: null, source: "paper", status: "present" }
    : { key, label, onPaper: false, paperValue: null, foundValue: null, source: "paper", status: "missing", missingLabel: "No" };
}

export function buildReadonlyChecks(record: OathPreviewRecord | PreviewRecord): VerifyCheck[] {
  const activeStatus = activeStatusValue(record.verification);
  const activeCheck = valueCheck("activeStatus", "Active Status", activeStatus, "ucpath");

  if (isOathShapedRecord(record)) {
    const eidSource =
      record.matchSource === "eid-lookup" || record.matchSource === "roster" || record.matchSource === "llm"
        ? "ucpath"
        : "paper";
    if (record.formKind === "oath") {
      return [
        valueCheck("name", "Printed Name", nonEmpty(record.printedName), "paper"),
        valueCheck("eid", "Employee ID", nonEmpty(record.employeeId), eidSource),
        valueCheck("dateSigned", "Date Signed", nonEmpty(record.dateSigned), "paper"),
        boolCheck("employeeSigned", "Employee Signed", record.employeeSigned === true),
        boolCheck("officerSigned", "Officer Signed", record.officerSigned === true),
        activeCheck,
      ];
    }
    return [
      valueCheck("name", "Printed Name", nonEmpty(record.printedName), "paper"),
      valueCheck("eid", "Employee ID", nonEmpty(record.employeeId), eidSource),
      activeCheck,
    ];
  }

  return [
    valueCheck("name", "Name", nonEmpty(record.employee?.name), "paper"),
    valueCheck("eid", "Employee ID", nonEmpty(record.employee?.employeeId), "ucpath"),
    valueCheck("ecName", "Emergency Contact", nonEmpty(record.emergencyContact?.name), "paper"),
    valueCheck("ecRelationship", "Relationship", nonEmpty(record.emergencyContact?.relationship), "paper"),
    activeCheck,
  ];
}

function wrongFormKindHint(formKind: string): string {
  if (formKind === "emergency-contact") {
    return "This page looks like an Emergency Contact form, not an oath — re-run it through the Emergency Contact or Verify workflow to extract its fields.";
  }
  if (formKind === "oath") {
    return "This page looks like an oath form, not an Emergency Contact form — re-run it through the Oath Signature or Verify workflow to extract its fields.";
  }
  return "This page was not recognized as the expected form — re-run it through the Verify workflow to confirm its content.";
}

function withWrongFormHint(warnings: string[], formKind: string, nativeForm: "oath" | "emergency-contact"): string[] {
  if (formKind === nativeForm) return warnings;
  const hint = wrongFormKindHint(formKind);
  return warnings.includes(hint) ? warnings : [...warnings, hint];
}

export function toReadonlyVerifyRecord(
  record: OathPreviewRecord | PreviewRecord,
): VerifyPreviewRecord {
  const checks = buildReadonlyChecks(record);

  if (isOathShapedRecord(record)) {
    const warnings = withWrongFormHint(record.warnings, record.formKind, "oath");
    return {
      formKind: record.formKind,
      sourcePage: record.sourcePage,
      printedName: record.printedName,
      employeeId: record.employeeId ?? "",
      name: nonEmpty(record.printedName) ?? "",
      ...(record.formKind === "oath"
        ? {
            employeeSigned: record.employeeSigned ?? null,
            officerSigned: record.officerSigned ?? null,
          }
        : {}),
      matchState: record.matchState,
      selected: record.selected,
      warnings,
      checks,
      matchConfidence: record.matchConfidence,
    };
  }

  const warnings = withWrongFormHint(record.warnings, record.formKind, "emergency-contact");
  return {
    formKind: record.formKind,
    sourcePage: record.sourcePage,
    printedName: record.employee?.name ?? null,
    employeeId: record.employee?.employeeId ?? "",
    name: nonEmpty(record.employee?.name) ?? "",
    matchState: record.matchState,
    selected: record.selected,
    warnings,
    checks,
    matchConfidence: record.matchConfidence,
  };
}

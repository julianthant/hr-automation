import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { extractField } from "@hr-automation/systems/crm/extract";
import { ExtractionError } from "@hr-automation/systems/crm/types";
import { parseDepartmentNumber } from "@hr-automation/services/workbooks/spreadsheet";

const FIELD_MAP: Record<string, string[]> = {
  positionNumber: ["Position Number", "Position #", "Position No"],
  firstName: ["First Name", "Legal First Name"],
  lastName: ["Last Name", "Legal Last Name"],
  middleName: ["Middle Name", "Middle Initial"],
  ssn: ["SSN (National ID)", "SSN", "Social Security Number"],
  address: ["Address Line 1", "Address", "Street Address"],
  addressLine2: ["Address Line 2"],
  city: ["City"],
  state: ["State"],
  postalCode: ["Postal Code", "Zip Code", "ZIP"],
  wage: ["Compensation rate", "Compensation Rate", "Wage", "Pay Rate"],
  dob: ["Date of Birth", "DOB", "Birth Date"],
  phone: ["Cell Phone", "Mobile Phone", "Phone", "Phone Number"],
  email: ["Email", "Email Address", "Personal Email"],
  appointment: ["Appointment", "Appointment Number", "Appt"],
  effectiveDate: [
    "First Day of Service (Effective Date)",
    "First Day of Service",
    "Effective Date",
    "Start Date",
  ],
  expectedJobEndDate: [
    "Expected Job End Date (if applicable)",
    "Expected Job End Date",
    "Job End Date",
  ],
};

const CRM_EMPTY_PLACEHOLDERS = new Set(["n/a", "na", "n.a.", "none", "-", "--", "null"]);

export function normalizeCrmPlaceholder(value: string | null): string | null {
  if (value == null) return value;
  return CRM_EMPTY_PLACEHOLDERS.has(value.trim().toLowerCase()) ? "" : value;
}

export function parseAppointmentNumber(rawLabel: string): string {
  const numMatch = rawLabel.match(/(\d+)/);
  if (!numMatch?.[1]) {
    throw new ExtractionError(
      `Appointment label "${rawLabel}" has no recognizable appointment number -- `
      + `refusing to pass the raw label through as employeeClassification`,
      ["appointment"],
    );
  }
  return numMatch[1];
}

export async function extractRawFields(
  page: Page,
): Promise<Record<string, string | null>> {
  const raw: Record<string, string | null> = {};

  for (const [field, labels] of Object.entries(FIELD_MAP)) {
    log.step(`Extracting ${field}...`);
    let value: string | null = null;
    let matchedLabel: string | null = null;

    for (const label of labels) {
      value = await extractField(page, label);
      if (value) {
        matchedLabel = label;
        break;
      }
    }

    const beforeNormalize = value;
    value = normalizeCrmPlaceholder(value);
    if (beforeNormalize && !value) {
      log.step(`CRM field "${field}": placeholder ${JSON.stringify(beforeNormalize)} treated as empty`);
    }

    if (field === "appointment" && value) {
      value = parseAppointmentNumber(value);
    }

    if (value && matchedLabel) {
      const displayVal = field === "ssn" ? "***-**-" + value.slice(-4) : value.slice(0, 50);
      log.step(`CRM field "${field}": matched label "${matchedLabel}" → value "${displayVal}"`);
    }

    raw[field] = value;
  }

  return raw;
}

export async function extractRecordPageFields(
  page: Page,
): Promise<{ departmentNumber: string | null; recruitmentNumber: string | null }> {
  log.step("Extracting record page fields (dept#, recruitment#)...");

  const DEPT_LABELS = ["Department", "Department Name", "Dept"];
  const RECRUIT_LABELS = ["Recruitment Number", "Recruitment #", "Recruitment No", "Req Number"];

  let deptText: string | null = null;
  for (const label of DEPT_LABELS) {
    deptText = await extractField(page, label);
    if (deptText) break;
  }

  let recruitmentNumber: string | null = null;
  for (const label of RECRUIT_LABELS) {
    recruitmentNumber = await extractField(page, label);
    if (recruitmentNumber) break;
  }

  const departmentNumber = deptText ? parseDepartmentNumber(deptText) : null;

  log.step(`Record page extraction complete (dept#: ${departmentNumber ? "found" : "not found"}, recruitment#: ${recruitmentNumber ? "found" : "not found"})`);

  return { departmentNumber, recruitmentNumber };
}

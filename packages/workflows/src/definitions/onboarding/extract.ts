import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { extractField } from "@hr-automation/systems/crm/extract";
import { ExtractionError } from "@hr-automation/systems/crm/types";
import { parseDepartmentNumber } from "@hr-automation/services/workbooks/spreadsheet";

/**
 * Maps each EmployeeData field name to an array of possible label strings
 * found on the UCPath Entry Sheet. Ordered by likelihood.
 */
/**
 * SELECTOR: adjusted from live testing on ONB_PPSEntrySheet page.
 * Labels on the UCPath Entry Sheet end with colons and some have
 * parenthetical clarifications. Order: exact live label first, then fallbacks.
 */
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
  // The UCPath Entry Sheet carries the real end date per hire — it is NOT a
  // per-fiscal-year constant. Reading it here removes an entire class of bug:
  // a stale hardcoded default made UCPath reject the whole transaction with
  // "Expected Job End Date cannot be before Job Effective Date" (live
  // 2026-08-18: a 09/11/2026 hire against a 06/30/2026 default). Label is
  // "Expected Job End Date (if applicable):" and can legitimately be blank.
  expectedJobEndDate: [
    "Expected Job End Date (if applicable)",
    "Expected Job End Date",
    "Job End Date",
  ],
};

/**
 * CRM placeholder strings that mean "this field is empty".
 *
 * Operators type "N/A" into optional CRM fields rather than leaving them blank.
 * Passing that through verbatim writes the literal text into the downstream
 * system: live 2026-08-20 an I-9 Employee Profile was submitted with Middle Name
 * "N/A" and Save & Continue produced no confirmation, failing both affected
 * hires, while an genuinely-blank middle name saved fine.
 *
 * Matched case-insensitively after trimming; anything else is preserved exactly.
 */
const CRM_EMPTY_PLACEHOLDERS = new Set(["n/a", "na", "n.a.", "none", "-", "--", "null"]);

/** "" when the scraped value is a CRM placeholder for empty; otherwise unchanged. */
export function normalizeCrmPlaceholder(value: string | null): string | null {
  if (value == null) return value;
  return CRM_EMPTY_PLACEHOLDERS.has(value.trim().toLowerCase()) ? "" : value;
}

/**
 * Parses just the appointment number out of a scraped Appointment label
 * (e.g. "Casual/Restricted 5" → "5"). The result becomes `data.appointment`,
 * which `enter.ts` fills verbatim into UCPath's live "Employee Classification"
 * field on the Smart HR transaction -- an unmapped raw label must never ship
 * downstream as a classification code, so a label with no recognizable number
 * throws instead of silently passing the raw text through (fail loud, per
 * root CLAUDE.md).
 */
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

/**
 * Extract all employee data fields from the current page.
 * Uses FIELD_MAP to try multiple label variants for each field.
 *
 * IMPORTANT: Logs field names only -- NEVER logs extracted values (PII).
 */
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

    // "N/A" and friends are how operators write "empty" in CRM. Normalise them
    // to "" so the placeholder is never typed into a downstream system.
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

/**
 * Extract department number and recruitment number from the CRM record page
 * (ONB_ViewOnboarding). MUST be called AFTER selectLatestResult() and BEFORE
 * navigateToSection("UCPath Entry Sheet").
 *
 * Department number is parsed from parenthesized text in the department field
 * (e.g., "Computer Science (000412)" -> "000412").
 *
 * IMPORTANT: Logs field names only -- NEVER logs extracted values (PII).
 */
export async function extractRecordPageFields(
  page: Page,
): Promise<{ departmentNumber: string | null; recruitmentNumber: string | null }> {
  log.step("Extracting record page fields (dept#, recruitment#)...");

  // SELECTOR: best-guess labels -- need live verification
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

  // Parse department number from parenthesized text
  const departmentNumber = deptText ? parseDepartmentNumber(deptText) : null;

  log.step(`Record page extraction complete (dept#: ${departmentNumber ? "found" : "not found"}, recruitment#: ${recruitmentNumber ? "found" : "not found"})`);

  return { departmentNumber, recruitmentNumber };
}

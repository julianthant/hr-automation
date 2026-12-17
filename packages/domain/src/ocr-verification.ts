import { isAcceptedHdhDepartment } from "./hdh/departments.js";

function looksInactiveHrLabel(hr: string): boolean {
  return /inactive|terminated|separated/i.test(hr);
}

function parseBoolish(v: unknown): boolean | undefined {
  if (v === true || v === "true") return true;
  if (v === false || v === "false") return false;
  return undefined;
}

function looksActiveHrCell(hrRaw: string | undefined): boolean {
  const hr = hrRaw?.trim() ?? "";
  if (!hr || looksInactiveHrLabel(hr)) return false;
  if (/^active\b/i.test(hr)) return true;
  return /\bactive\b/i.test(hr);
}

interface VerificationData {
  activeStatus?: string;
  isActive?: string | boolean;
  isHdhAccepted?: string | boolean;
  hrStatus?: string;
  department?: string;
  personOrgScreenshot?: string;
  terminationDate?: string;
}

interface Verification {
  state: "verified" | "inactive" | "non-hdh" | "lookup-failed";
  hrStatus?: string;
  department?: string;
  screenshotFilename: string;
  checkedAt: string;
  error?: string;
}

export function computeOcrVerification(d: VerificationData): Verification {
  const checkedAt = new Date().toISOString();
  const screenshotFilename = d.personOrgScreenshot ?? "";
  const activeSummary = d.activeStatus?.trim().toLowerCase() ?? "";
  if (activeSummary) {
    if (activeSummary === "active") {
      return { state: "verified", hrStatus: d.hrStatus, department: d.department ?? "", screenshotFilename, checkedAt };
    }
    if (activeSummary === "non-hdh") {
      return { state: "non-hdh", hrStatus: d.hrStatus, department: d.department ?? "", screenshotFilename, checkedAt };
    }
    if (activeSummary === "inactive") {
      return { state: "inactive", hrStatus: d.hrStatus, department: d.department, screenshotFilename, checkedAt };
    }
    if (activeSummary === "n/a") {
      return {
        state: "lookup-failed",
        error: "n/a — CRM only (no UCPath active status)",
        hrStatus: d.hrStatus,
        department: d.department,
        checkedAt,
        screenshotFilename,
      };
    }
    return {
      state: "lookup-failed",
      error: d.activeStatus?.trim() || activeSummary,
      checkedAt,
      screenshotFilename,
    };
  }

  return verifyEmployment(d, checkedAt, screenshotFilename);
}

function verifyEmployment(d: VerificationData, checkedAt: string, screenshotFilename: string): Verification {
  const iso = parseBoolish(d.isActive);
  const hdhOk = parseBoolish(d.isHdhAccepted);
  if (iso === true && hdhOk === true) {
    return {
      state: "verified",
      hrStatus: d.hrStatus,
      department: d.department ?? "",
      screenshotFilename,
      checkedAt,
    };
  }
  if (iso === false) {
    return {
      state: "inactive",
      hrStatus: d.hrStatus,
      department: d.department,
      screenshotFilename,
      checkedAt,
    };
  }
  if (iso === true && hdhOk === false) {
    return {
      state: "non-hdh",
      hrStatus: d.hrStatus,
      department: d.department ?? "",
      screenshotFilename,
      checkedAt,
    };
  }

  const hr = (d.hrStatus ?? "").trim();
  if (!hr) return { state: "lookup-failed", error: "no result", checkedAt, screenshotFilename };
  const active = looksActiveHrCell(hr);
  const hdh = isAcceptedHdhDepartment(d.department ?? null);
  if (!active) return { state: "inactive", hrStatus: d.hrStatus, department: d.department, screenshotFilename, checkedAt };
  if (!hdh) return { state: "non-hdh", hrStatus: d.hrStatus, department: d.department ?? "", screenshotFilename, checkedAt };
  return { state: "verified", hrStatus: d.hrStatus, department: d.department ?? "", screenshotFilename, checkedAt };
}

import {
  displayPersonName,
  parseLastFirstName,
} from "./person-name.js";

export interface OcrNameParts {
  firstName: string;
  lastName: string;
  display: string;
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function splitOcrPersonName(fullName: string | null | undefined): OcrNameParts {
  const display = displayPersonName(fullName);
  if (!display) return { firstName: "", lastName: "", display: "" };

  const parsed = parseLastFirstName(display);
  if (parsed) {
    const middle = parsed.middleName ? ` ${parsed.middleName}` : "";
    return {
      firstName: `${parsed.firstName}${middle}`.trim(),
      lastName: parsed.lastName,
      display: parsed.display,
    };
  }

  const parts = display.split(/\s+/).filter(Boolean);
  const lastName = parts.pop();
  if (lastName && parts.length) {
    return {
      firstName: parts.join(" "),
      lastName,
      display,
    };
  }

  return { firstName: display, lastName: "", display };
}

export function resolveOcrPersonDisplayName(parts: {
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
}): string {
  const firstName = nonEmpty(parts.firstName);
  const lastName = nonEmpty(parts.lastName);
  if (firstName && lastName) {
    return displayPersonName(`${lastName}, ${firstName}`);
  }
  if (firstName) return displayPersonName(firstName) || firstName;
  if (lastName) return displayPersonName(lastName) || lastName;
  return displayPersonName(parts.fullName) || "";
}

export function readOcrPersonNameParts(parts: {
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
}): OcrNameParts {
  const firstName = nonEmpty(parts.firstName);
  const lastName = nonEmpty(parts.lastName);
  if (firstName || lastName) {
    return {
      firstName: firstName ?? "",
      lastName: lastName ?? "",
      display: resolveOcrPersonDisplayName(parts),
    };
  }
  return splitOcrPersonName(parts.fullName);
}

export function mergeOcrPersonNameParts(
  current: {
    firstName?: string | null;
    lastName?: string | null;
    fullName?: string | null;
  },
  patch: { firstName?: string; lastName?: string },
): { firstName: string; lastName: string; name: string } {
  const parts = readOcrPersonNameParts(current);
  const firstName = patch.firstName ?? parts.firstName;
  const lastName = patch.lastName ?? parts.lastName;
  return {
    firstName,
    lastName,
    name: resolveOcrPersonDisplayName({ firstName, lastName }),
  };
}

function looksLikeEmployeeId(value: string): boolean {
  return /^\d{5,}$/.test(value.trim());
}

export function applyPersonLookupNameToOcrRecord(
  rec: Record<string, unknown>,
  data: Record<string, string> | undefined,
): string | undefined {
  const resolvedName = nonEmpty(data?.resolvedName);
  const searchName = nonEmpty(data?.searchName);
  const nameSource =
    resolvedName ??
    (searchName && !looksLikeEmployeeId(searchName) ? searchName : undefined);
  if (!nameSource) return undefined;

  const { firstName, lastName, display } = splitOcrPersonName(nameSource);
  if (!display) return nameSource;

  if ("employee" in rec && rec.employee && typeof rec.employee === "object") {
    const employee = rec.employee as Record<string, unknown>;
    employee.firstName = firstName;
    employee.lastName = lastName;
    employee.name = display;
    return nameSource;
  }

  if ("printedName" in rec || !("employee" in rec)) {
    rec.firstName = firstName;
    rec.lastName = lastName;
    if (typeof rec.printedName !== "string" || !rec.printedName.trim()) {
      rec.printedName = display;
    }
  }
  return nameSource;
}

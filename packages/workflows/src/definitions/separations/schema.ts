import { z } from "zod/v4";
import { formatMmDdYyyy, todayMmDdYyyy } from "@hr-automation/domain/dates";

export { todayMmDdYyyy };

export const SeparationDataSchema = z.object({
  docId: z.string().min(1),
  employeeName: z.string().min(1),
  eid: z.string().regex(/^\d{5,}$/, "EID must be 5+ digits"),
  lastDayWorked: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, "Must be MM/DD/YYYY"),
  separationDate: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, "Must be MM/DD/YYYY"),
  terminationType: z.string().min(1),
  location: z.string().optional(),

  isVoluntary: z.boolean().optional(),
  terminationEffDate: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, "Must be MM/DD/YYYY"),
  separationComment: z.string().optional(),

  deptId: z.string().optional(),
  departmentDescription: z.string().optional(),
  jobCode: z.string().optional(),
  jobDescription: z.string().optional(),

  foundInNewKronos: z.boolean().optional(),

  transactionNumber: z.string().optional(),
});

export type SeparationData = z.infer<typeof SeparationDataSchema>;

export function computeTerminationEffDate(separationDate: string): string {
  const date = parseDate(separationDate);
  date.setDate(date.getDate() + 1);
  return formatMmDdYyyy(date);
}

export function computeSeparationDate(
  lastDayWorked: string,
  sickDates: string[] = [],
  holidayDates: string[] = [],
): string {
  let latest = lastDayWorked;
  let latestTime = parseDate(lastDayWorked).getTime();
  for (const d of [...sickDates, ...holidayDates]) {
    const t = parseDate(d).getTime();
    if (t > latestTime) {
      latest = d;
      latestTime = t;
    }
  }
  return latest;
}

export function buildTerminationComments(
  terminationEffDate: string,
  lastDayWorked: string,
  docId: string,
  leave?: { sickDates?: string[]; holidayDates?: string[]; separationDate?: string },
): string {
  const sickDates = leave?.sickDates ?? [];
  const holidayDates = leave?.holidayDates ?? [];

  const sepDate =
    leave?.separationDate ?? computeSeparationDate(lastDayWorked, sickDates, holidayDates);
  const sepDateTime = parseDate(sepDate).getTime();

  const rawLatestSick = sickDates.length >= 1 ? sickDates[sickDates.length - 1] : null;
  const latestSick =
    rawLatestSick && parseDate(rawLatestSick).getTime() >= sepDateTime ? rawLatestSick : null;

  const rawLatestHoliday = holidayDates.length >= 1 ? holidayDates[holidayDates.length - 1] : null;
  const latestHoliday =
    rawLatestHoliday && parseDate(rawLatestHoliday).getTime() >= sepDateTime ? rawLatestHoliday : null;

  const sickClause = latestSick ? ` Sick Leave on ${latestSick}.` : "";

  let holidayClause = "";
  if (latestHoliday) {
    if (holidayDates.length === 1) {
      holidayClause = ` Holiday Pay on ${holidayDates[0]}.`;
    } else if (holidayDates.length >= 2) {
      holidayClause = ` Holiday Pay from ${holidayDates[0]} to ${holidayDates[holidayDates.length - 1]}.`;
    }
  }

  let leaveClause: string;
  if (latestSick && latestHoliday) {
    leaveClause =
      parseDate(latestHoliday).getTime() > parseDate(latestSick).getTime()
        ? holidayClause
        : sickClause;
  } else {
    leaveClause = sickClause || holidayClause;
  }

  return (
    `Termination eff ${terminationEffDate}. Last Day Worked ${lastDayWorked}.` +
    leaveClause +
    ` Kuali form #${docId}.`
  );
}

const REASON_CODE_MAP: Record<string, string> = {
  "Accepted Another Job": "Resign - Accept Another Job",
  "Attend School": "Resign - Attend School",
  "Dissatisfied w/Job": "Resign - Dissatisfied w/ Job",
  "Look for Another Job": "Resign - Look For Another Job",
  "Military Service": "Resign - Military Service",
  "Move out of Area": "Resign - Moved out of Area",
  "No Reason Given": "Resign - No Reason Given",
  "Personal Reasons": "Resign - Personal Reasons",
  "Quit without Notice": "Resign - Quit Without Notice",
  "Self-Employment": "Resign - Self Employment",
  "Retirement": "Voluntary Separation Program",
  "Transferring to a different UCSD department (outside of RRSS)": "Transfer - Intra Location",
  "Transferring to another UC Campus (outside of UCSD)": "Interlocation (BU) Transfer",
  "Graduated/No longer a Student": "No Longer Student",
  "Appointment Expired": "Appointment Expired",
  "Never Started Employment": "Never Started Employment",
};

export function mapReasonCode(terminationType: string): string {
  if (REASON_CODE_MAP[terminationType]) {
    return REASON_CODE_MAP[terminationType];
  }

  if (!terminationType.trim()) {
    return "Resign - No Reason Given";
  }

  const lowerType = terminationType.toLowerCase();
  for (const [kualiType, ucpathReason] of Object.entries(REASON_CODE_MAP)) {
    if (lowerType.includes(kualiType.toLowerCase()) || kualiType.toLowerCase().includes(lowerType)) {
      return ucpathReason;
    }
  }

  return "Resign - No Reason Given";
}

export function getInitials(fullName: string): string {
  return fullName
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

function parseDate(dateStr: string): Date {
  const [m, d, y] = dateStr.split("/").map(Number);
  return new Date(y, m - 1, d);
}

export function computeKronosDateRange(
  separationDate: string,
  currentDate: string,
): { startDate: string; endDate: string } {
  const strictDate = (value: string, label: string): Date => {
    if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(value)) throw new Error(`Invalid ${label}: "${value}"`);
    const date = parseDate(value);
    const [month, day, year] = value.split("/").map(Number);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      throw new Error(`Invalid ${label}: "${value}"`);
    }
    return date;
  };
  const separation = strictDate(separationDate, "Kuali separation date");
  const end = strictDate(currentDate, "current date");
  const start = new Date(separation.getFullYear(), separation.getMonth() - 1, 1);
  if (start > end) {
    throw new Error(
      `Kronos search start ${formatMmDdYyyy(start)} (the month before Kuali separation ${formatMmDdYyyy(separation)}) is after current date ${formatMmDdYyyy(end)}`,
    );
  }
  return { startDate: formatMmDdYyyy(start), endDate: formatMmDdYyyy(end) };
}

export function buildDateChangeComments(
  originalLastDay: string,
  newLastDay: string,
  initials: string,
): string {
  if (originalLastDay === newLastDay) return "";
  return `Updated Last Day Worked from ${originalLastDay} to ${newLastDay} per Kronos timesheet. -${initials}`;
}

export function buildSeparationDateChangeComment(
  originalSeparationDate: string,
  newSeparationDate: string,
  initials: string,
): string {
  if (originalSeparationDate === newSeparationDate) return "";
  return `Updated Separation Date from ${originalSeparationDate} to ${newSeparationDate} per Kronos timesheet. -${initials}`;
}

export function buildDuplicateTerminationComment(
  docId: string,
  initials: string,
  today: string,
): string {
  return (
    `Duplicate termination. Re Kuali Form #${docId}. -${initials} ${today}\n` +
    `EE termination approved on UCPath. -${initials} ${today}`
  );
}

export function joinComments(...parts: string[]): string {
  return parts.map((p) => p.trim()).filter(Boolean).join("\n");
}

export function validateLastDayWorked(
  dateStr: string,
  fieldLabel: string = "Last Day Worked",
): void {
  const [m, d, y] = dateStr.split("/").map(Number);
  if (!m || !d || !y) {
    throw new Error(`${fieldLabel} has unparseable date: "${dateStr}" (expected MM/DD/YYYY)`);
  }
  const supplied = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (supplied.getTime() > today.getTime()) {
    throw new Error(
      `${fieldLabel} cannot be in the future: got "${dateStr}" (today is ${formatMmDdYyyy(today)}). Employee is not yet eligible for separation.`,
    );
  }
}

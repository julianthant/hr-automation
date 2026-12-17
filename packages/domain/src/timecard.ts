export interface TimecardDateRange {
  start: Date;
  end: Date;
}

export interface TimecardMonthDay {
  month: number;
  day: number;
}

export interface VisibleTimecardMonthDays {
  first: TimecardMonthDay;
  last: TimecardMonthDay;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function describeRange(range: TimecardDateRange): string {
  const f = (d: Date) =>
    `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
  return `${f(range.start)} – ${f(range.end)}`;
}

function assertValidDate(d: Date, label: string): void {
  if (!Number.isFinite(d.getTime())) {
    throw new Error(`[timecard] ${label} is not a valid Date`);
  }
}

function assertValidMonthDayBounds(value: TimecardMonthDay, label: string): void {
  if (
    !Number.isInteger(value.month) ||
    !Number.isInteger(value.day) ||
    value.month < 1 ||
    value.month > 12 ||
    value.day < 1 ||
    value.day > 31
  ) {
    throw new Error(
      `[timecard] impossible ${label} grid date ${value.month}/${value.day}`,
    );
  }
}

function composeMonthDay(value: TimecardMonthDay, year: number): Date | null {
  const composed = new Date(year, value.month - 1, value.day);
  if (
    composed.getFullYear() !== year ||
    composed.getMonth() !== value.month - 1 ||
    composed.getDate() !== value.day
  ) {
    return null;
  }
  return composed;
}

function visibleRangeCandidate(
  visible: VisibleTimecardMonthDays,
  startYear: number,
): TimecardDateRange | null {
  const firstOrdinal = visible.first.month * 100 + visible.first.day;
  const lastOrdinal = visible.last.month * 100 + visible.last.day;
  const endYear = lastOrdinal < firstOrdinal ? startYear + 1 : startYear;
  const start = composeMonthDay(visible.first, startYear);
  const end = composeMonthDay(visible.last, endYear);
  if (!start || !end) return null;
  const spanDays = (startOfDay(end) - startOfDay(start)) / (24 * 60 * 60 * 1000);
  if (spanDays < 0 || spanDays > 62) return null;
  return { start, end };
}

function requireSingleVisibleRange(
  candidates: TimecardDateRange[],
  detail: string,
): TimecardDateRange {
  if (candidates.length !== 1) {
    throw new Error(
      `[timecard] visible range ${detail} resolved to ${candidates.length} candidate periods — refusing to guess`,
    );
  }
  return candidates[0];
}

export function resolveCurrentVisibleTimecardRange(
  visible: VisibleTimecardMonthDays,
  now: Date = new Date(),
): TimecardDateRange {
  assertValidDate(now, "current-period reference");
  assertValidMonthDayBounds(visible.first, "first visible");
  assertValidMonthDayBounds(visible.last, "last visible");
  const anchor = startOfDay(now);
  const candidates: TimecardDateRange[] = [];
  let composable = false;
  for (let year = now.getFullYear() - 1; year <= now.getFullYear() + 1; year++) {
    const candidate = visibleRangeCandidate(visible, year);
    if (candidate) composable = true;
    if (
      candidate &&
      startOfDay(candidate.start) <= anchor &&
      anchor <= startOfDay(candidate.end)
    ) {
      candidates.push(candidate);
    }
  }
  if (!composable) {
    throw new Error(
      `[timecard] impossible visible current period ${visible.first.month}/${visible.first.day}–${visible.last.month}/${visible.last.day}`,
    );
  }
  if (candidates.length === 0) {
    throw new Error(
      `[timecard] visible current period ${visible.first.month}/${visible.first.day}–${visible.last.month}/${visible.last.day} does not contain ${now.toLocaleDateString("en-US")}`,
    );
  }
  return requireSingleVisibleRange(candidates, "for the current pay period");
}

export function resolvePreviousVisibleTimecardRange(
  visible: VisibleTimecardMonthDays,
  current: TimecardDateRange,
): TimecardDateRange {
  assertValidDate(current.start, "current range start");
  assertValidDate(current.end, "current range end");
  assertValidMonthDayBounds(visible.first, "first visible");
  assertValidMonthDayBounds(visible.last, "last visible");
  const currentStart = startOfDay(current.start);
  const candidates: TimecardDateRange[] = [];
  let composable = false;
  for (let year = current.start.getFullYear() - 1; year <= current.start.getFullYear(); year++) {
    const candidate = visibleRangeCandidate(visible, year);
    if (!candidate) continue;
    composable = true;
    const end = startOfDay(candidate.end);
    const gapDays = (currentStart - end) / (24 * 60 * 60 * 1000);
    if (end < currentStart && gapDays <= 62) candidates.push(candidate);
  }
  if (!composable) {
    throw new Error(
      `[timecard] impossible visible previous period ${visible.first.month}/${visible.first.day}–${visible.last.month}/${visible.last.day}`,
    );
  }
  return requireSingleVisibleRange(candidates, "before the verified current pay period");
}

export function formatTimecardDate(
  month: number,
  day: number,
  range: TimecardDateRange,
): string {
  assertValidDate(range.start, "range start");
  assertValidDate(range.end, "range end");
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(
      `[timecard] invalid month/day ${month}/${day} parsed from the timecard grid — cannot resolve a date`,
    );
  }

  const lo = startOfDay(range.start);
  const hi = startOfDay(range.end);
  if (lo > hi) {
    throw new Error(
      `[timecard] inverted date range ${describeRange(range)} while resolving ${month}/${day}`,
    );
  }

  let composable = 0;
  const candidates: number[] = [];
  for (let year = range.start.getFullYear(); year <= range.end.getFullYear(); year++) {
    const composed = new Date(year, month - 1, day);
    if (composed.getMonth() !== month - 1 || composed.getDate() !== day) continue;
    composable++;
    const t = composed.getTime();
    if (t >= lo && t <= hi) candidates.push(year);
  }

  if (composable === 0) {
    throw new Error(
      `[timecard] impossible date ${month}/${day} — no candidate year in ${describeRange(range)} has that calendar day`,
    );
  }
  if (candidates.length === 0) {
    throw new Error(
      `[timecard] ${month}/${day} falls outside the requested range ${describeRange(range)} in every candidate year — refusing to guess the year`,
    );
  }
  if (candidates.length > 1) {
    throw new Error(
      `[timecard] ${month}/${day} is ambiguous within ${describeRange(range)} — candidate years ${candidates.join(", ")}; narrow the range`,
    );
  }

  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${mm}/${dd}/${candidates[0]}`;
}

export function didPeriodLabelSwitch(
  before: string,
  after: string,
  currentLabelPattern?: RegExp,
): boolean {
  const b = before.trim().toLowerCase();
  const a = after.trim().toLowerCase();
  if (!b) return false;
  if (!a) return false;
  if (a === b) return false;
  if (currentLabelPattern && currentLabelPattern.test(after)) return false;
  return true;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function timecardCheckWindows(
  now: Date = new Date(),
): { current: TimecardDateRange; previous: TimecardDateRange } {
  const end = new Date(now.getTime() + 7 * DAY_MS);
  return {
    current: { start: new Date(now.getTime() - 60 * DAY_MS), end },
    previous: { start: new Date(now.getTime() - 120 * DAY_MS), end },
  };
}

import { PROPOSED_STATUS, type ProposedStatus } from "./demo-status";
import type { DemoRow } from "./demo-data";
import { effectiveStatus } from "./demo-data";
import { ALL_DEMO_ROWS, DEMO_DAYS, dayLabel, dayOfRow, topLevelRowsForDay } from "./demo-days";
import { buildWorkflowCategoryGroups, DEMO_WORKFLOWS, type DemoWorkflowId } from "./demo-wire";
import { DEMO_ARCHIVE, isTerminal } from "./demo-archive-wire";

export interface ReportSpan {
  key: string;
  label: string;
  days: string[];
}

export const REPORT_DAY_SPAN = "day";

export function reportSpansForDay(day: string): [ReportSpan, ReportSpan] {
  return [
    { key: REPORT_DAY_SPAN, label: dayLabel(day), days: [day] },
    { key: "all", label: `Every day the tracker holds (${DEMO_DAYS.length})`, days: DEMO_DAYS },
  ];
}

export const MANUAL_MINUTES: Record<DemoWorkflowId, number> = {
  separations: 22,
  onboarding: 35,
  "person-lookup": 4,
  "i9-lookup": 3,
  "work-study": 6,
  "kronos-pay-rule": 8,
  ocr: 15,
  "oath-signature": 5,
  "oath-upload": 12,
  "emergency-contact": 7,
  onbase: 10,
  "i9-check": 6,
  "crm-doc-download": 3,
  "sharepoint-download": 2,
  "old-kronos-reports": 20,
};

export const MANUAL_MINUTES_PROVENANCE =
  "an operator-maintained minutes-per-run figure for each workflow. It is not measured anywhere, and the report says so every place it is used rather than once in a footnote.";

export interface WorkflowLine {
  workflowId: DemoWorkflowId;
  label: string;
  code: string;
  runs: number;
  verified: number;
  warnings: number;
  failed: number;
  cancelled: number;
  outstanding: number;
  minutesSaved: number;
}

export interface LedgerLine {
  system: string;
  entries: number;
  prod: number;
  test: number;
}

export interface CategoryBlock {
  label: string;
  lines: WorkflowLine[];
  subtotal: WorkflowLine;
}

export interface OutstandingBucket {
  key: ProposedStatus;
  label: string;
  rows: DemoRow[];
}

export interface ActivityReport {
  span: ReportSpan;
  generatedAt: string;
  totals: {
    runs: number;
    verified: number;
    warnings: number;
    failed: number;
    cancelled: number;
    outstanding: number;
    people: number;
  };
  errorRatePct: number;
  byWorkflow: WorkflowLine[];
  byCategory: CategoryBlock[];
  hoursSaved: number;
  ledger: LedgerLine[];
  caveats: string[];
}

type CountBucket = "verified" | "warnings" | "failed" | "cancelled" | "outstanding";

function statusBucket(status: ProposedStatus): CountBucket {
  if (status === "verifiedDone") return "verified";
  if (status === "doneWarnings") return "warnings";
  if (status === "failed") return "failed";
  if (status === "cancelled") return "cancelled";
  return "outstanding";
}

function distinctPeople(days: Set<string>): number {
  const eids = new Set<string>();
  for (const row of Object.values(ALL_DEMO_ROWS)) {
    if (!days.has(dayOfRow(row))) continue;
    if (row.eid) eids.add(row.eid);
  }
  return eids.size;
}

export function buildActivityReport(span: ReportSpan, generatedAt: string): ActivityReport {
  const days = new Set(span.days);
  const rows: DemoRow[] = span.days.flatMap((day) => topLevelRowsForDay(day));

  const totals = { runs: 0, verified: 0, warnings: 0, failed: 0, cancelled: 0, outstanding: 0, people: 0 };
  const perWorkflow = new Map<DemoWorkflowId, WorkflowLine>();

  for (const row of rows) {
    const id = row.workflow.id;
    const line =
      perWorkflow.get(id) ??
      ({
        workflowId: id,
        label: row.workflow.label,
        code: row.workflow.code,
        runs: 0,
        verified: 0,
        warnings: 0,
        failed: 0,
        cancelled: 0,
        outstanding: 0,
        minutesSaved: 0,
      } satisfies WorkflowLine);

    const bucket = statusBucket(effectiveStatus(row));
    line.runs += 1;
    totals.runs += 1;
    line[bucket] += 1;
    totals[bucket] += 1;
    perWorkflow.set(id, line);
  }

  for (const line of perWorkflow.values()) {
    line.minutesSaved = (line.verified + line.warnings) * MANUAL_MINUTES[line.workflowId];
  }

  totals.people = distinctPeople(days);

  const terminal = totals.verified + totals.warnings + totals.failed + totals.cancelled;
  const errorRatePct = terminal === 0 ? 0 : Math.round((totals.failed / terminal) * 1000) / 10;

  const byWorkflow = [...perWorkflow.values()].sort((a, b) => b.runs - a.runs);
  const minutes = byWorkflow.reduce((n, line) => n + line.minutesSaved, 0);

  const byCategory: CategoryBlock[] = buildWorkflowCategoryGroups()
    .map((group) => {
      const lines = group.workflows
        .map((w) => perWorkflow.get(w.id))
        .filter((line): line is WorkflowLine => line !== undefined)
        .sort((a, b) => b.runs - a.runs);
      return { label: group.label, lines, subtotal: sumLines(group.label, lines) };
    })
    .filter((block) => block.lines.length > 0);

  const ledgerMap = new Map<string, LedgerLine>();
  for (const run of DEMO_ARCHIVE) {
    for (const entry of run.ledger) {
      const line = ledgerMap.get(entry.system) ?? { system: entry.system, entries: 0, prod: 0, test: 0 };
      line.entries += 1;
      if (entry.instance === "prod") line.prod += 1;
      else line.test += 1;
      ledgerMap.set(entry.system, line);
    }
  }

  return {
    span,
    generatedAt,
    totals,
    errorRatePct,
    byWorkflow,
    byCategory,
    hoursSaved: Math.round((minutes / 60) * 10) / 10,
    ledger: [...ledgerMap.values()].sort((a, b) => b.entries - a.entries),
    caveats: [
      `Hours saved is an ESTIMATE — ${MANUAL_MINUTES_PROVENANCE} It multiplies the operator's per-workflow minutes by the runs that actually finished — failed and cancelled runs contribute nothing, because a run that broke cost time rather than saving it.`,
      "Error rate counts only runs that reached a terminal state. Anything queued, running, waiting on you or parked is excluded and reported separately as outstanding, so a busy day cannot read as a finished one.",
      `${totals.outstanding} run${totals.outstanding === 1 ? " is" : "s are"} still outstanding in this span. That work is not represented in hours saved.`,
      "People are counted by EID across every row including group members, so one person appearing in two runs counts once and a 50-person roster counts as 50.",
      "Ledger entries are what was actually filed in a real HR system. They are never pruned and never archived, which is why they can outlive the runs that filed them.",
    ],
  };
}

function sumLines(label: string, lines: WorkflowLine[]): WorkflowLine {
  return lines.reduce<WorkflowLine>(
    (acc, line) => ({
      ...acc,
      runs: acc.runs + line.runs,
      verified: acc.verified + line.verified,
      warnings: acc.warnings + line.warnings,
      failed: acc.failed + line.failed,
      cancelled: acc.cancelled + line.cancelled,
      outstanding: acc.outstanding + line.outstanding,
      minutesSaved: acc.minutesSaved + line.minutesSaved,
    }),
    {
      workflowId: "ocr",
      label,
      code: "",
      runs: 0,
      verified: 0,
      warnings: 0,
      failed: 0,
      cancelled: 0,
      outstanding: 0,
      minutesSaved: 0,
    },
  );
}

export function outstandingRows(span: ReportSpan): DemoRow[] {
  return span.days.flatMap((day) => topLevelRowsForDay(day)).filter((row) => !isTerminal(effectiveStatus(row)));
}

export const OUTSTANDING_ORDER: ProposedStatus[] = ["waiting", "parked", "running", "queued"];

export function outstandingBuckets(span: ReportSpan): OutstandingBucket[] {
  const rows = outstandingRows(span);
  return OUTSTANDING_ORDER.map((key) => ({
    key,
    label: PROPOSED_STATUS[key].label,
    rows: rows.filter((row) => effectiveStatus(row) === key),
  })).filter((bucket) => bucket.rows.length > 0);
}

export function workflowLabel(id: DemoWorkflowId): string {
  return DEMO_WORKFLOWS[id].label;
}

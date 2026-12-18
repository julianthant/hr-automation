import { test } from "vitest";
import assert from "node:assert/strict";
import {
  DEMO_DAY,
  plural,
  tabsForPanelKind,
  TAB_LABEL,
  type PanelKind,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-wire.js";
import { DS_STATUS } from "../../../apps/dashboard/src/components/dev/rebuild-demo/ds/primitives-status.js";
import { PANEL_KINDS, tabNamesForPanelKind } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-catalog.js";
import {
  buildActivityReport,
  outstandingRows,
  REPORT_DAY_SPAN,
  reportSpansForDay,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-report-wire.js";
import { ALL_DEMO_ROWS, DEMO_DAYS, topLevelRowsForDay } from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-days.js";

test("the quiet terminal status is `Done`, and nothing in the corpus says `Verified done`", () => {
  assert.equal(DS_STATUS.verifiedDone.label, "Done");
  assert.equal(DS_STATUS.doneWarnings.label, "Done");

  const offenders: string[] = [];
  for (const row of Object.values(ALL_DEMO_ROWS)) {
    const haystack = [row.receipt?.headline, row.receipt?.note, row.outcome.text, ...(row.lines ?? []).map((l) => l.text)];
    for (const text of haystack) {
      if (typeof text === "string" && text.includes("Verified done")) offenders.push(`${row.id}: ${text}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the report's single-day span is the day it is given, not the live day", () => {
  for (const day of DEMO_DAYS) {
    const spans = reportSpansForDay(day);
    assert.equal(spans[0].key, REPORT_DAY_SPAN);
    assert.deepEqual(spans[0].days, [day], `the day span for ${day} must hold exactly that day`);
  }
  const older = DEMO_DAYS[0];
  assert.notEqual(older, DEMO_DAY);
  assert.notDeepEqual(reportSpansForDay(older)[0].days, reportSpansForDay(DEMO_DAY)[0].days);
});

test("every report total comes off the same day partition the queue reads", () => {
  for (const day of DEMO_DAYS) {
    const span = reportSpansForDay(day)[0];
    const report = buildActivityReport(span, "12:00 PM");
    const rows = topLevelRowsForDay(day);
    assert.equal(report.totals.runs, rows.length, `${day}: the report and the queue must count the same rows`);
    assert.equal(
      report.byWorkflow.reduce((n, line) => n + line.runs, 0),
      rows.length,
    );
    for (const row of outstandingRows(span)) {
      assert.ok(rows.some((r) => r.id === row.id), `${day}: ${row.id} is outstanding but not on this day`);
    }
  }
});

test("the catalog's tab lists ARE the panel's own derivation", () => {
  for (const spec of PANEL_KINDS) {
    assert.deepEqual(
      [...spec.tabs],
      tabsForPanelKind(spec.key).map((tab) => TAB_LABEL[tab]),
      `${spec.name} must render the tabs the panel derives`,
    );
  }
});

test("no panel kind serves a Data tab, and none of them can", () => {
  const kinds: PanelKind[] = ["run", "review", "group", "member"];
  for (const kind of kinds) {
    const names = tabNamesForPanelKind(kind);
    assert.ok(!names.includes("Data"), `${kind} must not offer a Data tab — Data is a context-rail section`);
    assert.ok(!names.includes("Screenshots"), `${kind} must not offer a Screenshots tab — captures belong inside Receipt`);
  }
  assert.deepEqual(kinds.filter((k) => tabNamesForPanelKind(k).includes("Review")), ["review"]);
  assert.deepEqual(kinds.filter((k) => tabNamesForPanelKind(k).includes("People")), ["group"]);
});

test("nothing deleted from the panel is listed as always visible", () => {
  const alwaysVisible = PANEL_KINDS.flatMap((spec) => spec.pinned).join(" ");
  assert.ok(!/gate banner/i.test(alwaysVisible), "the gate banner was deleted in wave 6 — the decision is inline in the stream");
  assert.ok(!/evidence bar/i.test(alwaysVisible), "screenshot evidence belongs inside Receipt, not in a bar above the tabs");
  assert.ok(!/\bData tab\b/i.test(alwaysVisible), "Data is a context-rail section, not a tab");
});

test("the standalone OCR outcome keeps only the facts the operator acts on", () => {
  const report = ALL_DEMO_ROWS["ocr-verify"];
  assert.ok(report, "the standalone OCR report fixture is missing");
  assert.equal(report.outcome.text, "Report complete — 3 people read · 2 completeness gaps on page 2");
  assert.doesNotMatch(report.outcome.text, /nothing downstream|does not start work/i);
});

test("plural() never prints `1 nodes`", () => {
  assert.equal(plural(1, "node"), "1 node");
  assert.equal(plural(0, "node"), "0 nodes");
  assert.equal(plural(2, "node"), "2 nodes");
  assert.equal(plural(1, "person", "people"), "1 person");
  assert.equal(plural(0, "person", "people"), "0 people");
  assert.equal(plural(7, "person", "people"), "7 people");
  assert.equal(plural(1, "match", "matches"), "1 match");
  assert.equal(plural(1, "delegated person lookup"), "1 delegated person lookup");
  assert.equal(plural(3, "delegated person lookup"), "3 delegated person lookups");
});

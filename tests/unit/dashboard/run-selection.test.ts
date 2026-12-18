import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "vitest";
import { RunSelector } from "../../../apps/dashboard/src/components/log-panel/RunSelector.js";
import { combineRuns } from "../../../apps/dashboard/src/components/hooks/useRunsForMergedEntry.js";
import { memberStatusSpec } from "../../../apps/dashboard/src/components/shared/status-styles.js";

const runs = [
  { itemId: "first", runId: "", runOrdinal: 0, status: "failed", timestamp: "01" },
  { itemId: "second", runId: "new", runOrdinal: 2, status: "done", timestamp: "02" },
];

function selector(activeRunId: string | null) {
  return renderToStaticMarkup(createElement(RunSelector, {
    runs, activeRunId, workflow: "example", onSelect: () => assert.fail("unexpected selection"),
  }));
}

test("a missing attempt cannot silently select another run", () => {
  assert.equal(selector("removed"), "");
  assert.match(selector(null), /Run #2 of 2/);
  assert.match(selector(""), /Run #0 of 2/);
});

test("the exact primary survives a partial read with an empty ID and zero ordinal", () => {
  const batch = [{ id: "first", runs: undefined }, { id: "second", runs: runs.slice(1) }];
  const result = combineRuns(batch, runs, null, "");
  assert.equal(result.runsError, true);
  assert.equal(result.activeRunId, "");
  assert.deepEqual(result.runs.map(r => [r.itemId, r.runOrdinal]), [["first", 0], ["second", 2]]);
});

test("unknown status keys cannot inherit an icon or a successful label", () => {
  for (const status of ["unavailable", "constructor", "__proto__"]) {
    const spec = memberStatusSpec({ status });
    assert.equal(spec.label, "queued");
    assert.ok(spec.Icon);
  }
});

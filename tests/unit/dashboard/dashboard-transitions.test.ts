import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { nextSurface } from "../../../apps/dashboard/src/components/log-panel/SurfaceTabs.js";
import { uploadStatus } from "../../../apps/dashboard/src/components/run-modal/RunModal.js";
import { resolveQueueSelection } from "../../../apps/dashboard/src/lib/dashboard-selection.js";
import { resolveRosterChoice, type RosterChoice } from "../../../apps/dashboard/src/components/run-modal/roster-choice.js";
import { resolveLogFilter } from "../../../apps/dashboard/src/components/log-panel/LogStream.js";
import {
  currentPlace, goBack, goForward, initNavHistory, selectPlace,
} from "../../../apps/dashboard/src/components/dev/rebuild-demo/demo-nav-history.js";

describe("run panel controls", () => {
  it("moves through visible tabs only and leaves vertical arrows alone", () => {
    const tabs = [{ key: "logs" }, { key: "screenshots" }, { key: "edit-data" }] as const;
    assert.equal(nextSurface(tabs, 0, "ArrowLeft"), "edit-data");
    assert.equal(nextSurface(tabs, 2, "ArrowRight"), "logs");
    assert.equal(nextSurface(tabs, 1, "ArrowRight"), "edit-data");
    assert.equal(nextSurface(tabs, 1, "Home"), "logs");
    assert.equal(nextSurface(tabs, 1, "End"), "edit-data");
    assert.equal(nextSurface(tabs, 1, "ArrowDown"), undefined);
  });

  it("distinguishes pending upload and server confirmation", () => {
    assert.equal(uploadStatus(null), "Preparing upload…");
    assert.equal(uploadStatus(0), "Preparing upload…");
    assert.equal(uploadStatus(43), "Uploading · 43%");
    assert.equal(uploadStatus(100), "Upload sent. Waiting for the server…");
  });
});

describe("merged queue selection", () => {
  const groups = [{ primary: { id: "new" }, siblings: [{ id: "prior" }] }];

  it("keeps a bookmark while the date is loading and then follows a folded sibling", () => {
    const requested = resolveQueueSelection("prior", [], null);
    assert.equal(requested, "prior");
    const redirected = resolveQueueSelection(requested, groups, null);
    assert.equal(redirected, "new");
    assert.equal(resolveQueueSelection(redirected, [], null), "new");
  });

  it("preserves an exact delegated row until leaving its parent", () => {
    assert.equal(resolveQueueSelection("prior", groups, new Set(["prior"])), "prior");
    assert.equal(resolveQueueSelection("prior", groups, new Set(["other"])), "new");
    assert.equal(resolveQueueSelection(null, groups, null), null);
  });
});

describe("roster source", () => {
  const initial: RosterChoice = { mode: "existing", source: "auto" };

  it("distinguishes an unknown directory from one confirmed empty", () => {
    assert.equal(resolveRosterChoice(initial, undefined, true), initial);
    assert.deepEqual(resolveRosterChoice(initial, 0, false), { mode: "download", source: "auto" });
    assert.deepEqual(resolveRosterChoice(initial, 0, true), { mode: "wait", source: "auto" });
  });

  it("returns to a local file after automatic wait or download", () => {
    const waiting = resolveRosterChoice(initial, 0, true);
    assert.deepEqual(resolveRosterChoice(waiting, 1, true), initial);
    const downloading = resolveRosterChoice(waiting, 0, false);
    assert.deepEqual(downloading, { mode: "download", source: "auto" });
    assert.equal(resolveRosterChoice(downloading, 0, true), downloading);
    assert.deepEqual(resolveRosterChoice(downloading, 2, false), initial);
  });

  it("keeps deliberate choices through refresh and releases a wait only when the queue drains", () => {
    for (const mode of ["none", "download", "wait"] as const) {
      const choice: RosterChoice = { mode, source: "user" };
      assert.equal(resolveRosterChoice(choice, 1, true), choice);
    }
    const wait: RosterChoice = { mode: "wait", source: "user" };
    assert.equal(resolveRosterChoice(wait, undefined, false), wait);
    assert.deepEqual(resolveRosterChoice(wait, 1, false), initial);
    assert.deepEqual(resolveRosterChoice(wait, 0, false), { mode: "download", source: "auto" });
  });
});

describe("log navigation", () => {
  const available = [{ key: "logs" }, { key: "preview" }, { key: "screenshots" }] as const;
  const selection = { surface: "screenshots", category: "errors", initialTab: "preview" } as const;

  it("respects a manual tab until an explicit deep link is armed again", () => {
    assert.equal(resolveLogFilter(selection, "preview", available), selection);
    const cleared = resolveLogFilter(selection, undefined, available);
    assert.equal(cleared.surface, "screenshots");
    assert.equal(cleared.category, "errors");
    assert.deepEqual(resolveLogFilter(cleared, "preview", available), {
      surface: "preview", category: "all", initialTab: "preview",
    });
  });

  it("falls back permanently when a surface disappears and preserves the category", () => {
    const fallback = resolveLogFilter(selection, "preview", [{ key: "logs" }]);
    assert.equal(fallback.surface, "logs");
    assert.equal(fallback.category, "errors");
    assert.equal(resolveLogFilter(fallback, "preview", available), fallback);
    assert.equal(resolveLogFilter(fallback, "events", available).category, "events");
  });
});

describe("demo panel navigation", () => {
  it("records one empty destination for a rail switch and restores the prior tab on Back", () => {
    const start = initNavHistory({ workflow: "Panel A", rowId: "sample", tab: "receipt" });
    const switched = selectPlace(start, "Panel B", "sample", "Panel A", "receipt");
    assert.equal(switched.places.length, 2);
    assert.equal(currentPlace(switched)?.rowId, "");
    const back = goBack(switched);
    assert.deepEqual(currentPlace(back), { workflow: "Panel A", rowId: "sample", tab: "receipt" });
    assert.equal(currentPlace(goForward(back))?.workflow, "Panel B");
    const linked = selectPlace(back, "Panel B", "target", "Panel B", null);
    assert.deepEqual(currentPlace(linked), { workflow: "Panel B", rowId: "target", tab: null });
    assert.equal(goForward(linked), linked);
  });
});

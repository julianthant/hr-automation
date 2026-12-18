import { privateValue } from "@hr-automation/platform/private-data";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  buildSearchHandler,
  buildSearchSummary,
  type SearchDeps,
} from "@hr-automation/tracker/dashboard/search";
import { dateLocal, type TrackerEntry } from "@hr-automation/tracker/jsonl";

/** Build a quick TrackerEntry fixture — defaults cover the common shape. */
function entry(partial: Partial<TrackerEntry>): TrackerEntry {
  return {
    workflow: "onboarding",
    timestamp: "2026-04-15T10:00:00.000Z",
    id: privateValue("ucsd:5fd131901ffd97e3"),
    runId: privateValue("ucsd:5fd131901ffd97e3") + "#1",
    status: "done",
    data: {},
    ...partial,
  };
}

/**
 * In-memory deps — keyed by workflow → date → entries. The search handler
 * walks workflows × dates via these callbacks, so the fixture doubles as
 * the date-range filter check.
 */
function makeDeps(
  bucket: Record<string, Record<string, TrackerEntry[]>>,
): SearchDeps {
  return {
    listWorkflows: () => Object.keys(bucket),
    listDates: (wf) => Object.keys(bucket[wf] ?? {}).sort().reverse(),
    readEntriesForDate: (wf, date) => bucket[wf]?.[date] ?? [],
  };
}

describe("buildSearchHandler", () => {
  it("returns [] for an empty query", () => {
    const handler = buildSearchHandler(makeDeps({}));
    assert.deepEqual(handler(""), []);
    assert.deepEqual(handler("   "), []);
  });

  it("matches against id, runId, emplId, email, docId, and name fields (case-insensitive)", () => {
    const bucket = {
      onboarding: {
        "2026-04-15": [
          entry({
            id: privateValue("ucsd:d584e8c08670091b"),
            data: { firstName: "Jane", lastName: "Smith", email: privateValue("ucsd:d584e8c08670091b") },
          }),
        ],
        "2026-04-14": [
          entry({
            id: privateValue("ucsd:16cce0623cf46eb5"),
            timestamp: "2026-04-14T10:00:00.000Z",
            data: { emplId: "EMP-99887", firstName: "Bob" },
          }),
        ],
      },
      separations: {
        "2026-04-15": [
          entry({
            workflow: "separations",
            id: "DOC-123",
            timestamp: "2026-04-15T11:00:00.000Z",
            data: { docId: "DOC-123", name: "Alice Smith" },
          }),
        ],
      },
    };
    const handler = buildSearchHandler(makeDeps(bucket));

    // Name match across workflows
    const smithResults = handler("smith", { days: 365 });
    assert.equal(smithResults.length, 2);
    assert.ok(smithResults.some((r) => r.id === privateValue("ucsd:d584e8c08670091b")));
    assert.ok(smithResults.some((r) => r.id === "DOC-123"));

    // emplId match
    const empResults = handler("EMP-998", { days: 365 });
    assert.equal(empResults.length, 1);
    assert.equal(empResults[0].id, privateValue("ucsd:16cce0623cf46eb5"));

    // docId match
    const docResults = handler("doc-123", { days: 365 });
    assert.equal(docResults.length, 1);
    assert.equal(docResults[0].id, "DOC-123");

    // id (email) match — case-insensitive
    const emailResults = handler("JANE@UCSD", { days: 365 });
    assert.equal(emailResults.length, 1);
    assert.equal(emailResults[0].id, privateValue("ucsd:d584e8c08670091b"));
  });

  it("sorts results by lastTs desc", () => {
    const bucket = {
      onboarding: {
        "2026-04-15": [
          entry({ id: privateValue("ucsd:7aec6ca531790983"), timestamp: "2026-04-15T09:00:00.000Z", data: { name: "Alice" } }),
          entry({ id: privateValue("ucsd:015f4314eca6250d"), timestamp: "2026-04-15T12:00:00.000Z", data: { name: "Alice" } }),
          entry({ id: privateValue("ucsd:12a61ab58f3a1f38"), timestamp: "2026-04-15T10:30:00.000Z", data: { name: "Alice" } }),
        ],
      },
    };
    const rows = buildSearchHandler(makeDeps(bucket))("alice", { days: 365 });
    assert.equal(rows.length, 3);
    assert.equal(rows[0].id, privateValue("ucsd:015f4314eca6250d")); // 12:00
    assert.equal(rows[1].id, privateValue("ucsd:12a61ab58f3a1f38")); // 10:30
    assert.equal(rows[2].id, privateValue("ucsd:7aec6ca531790983")); // 09:00
  });

  it("respects the limit parameter", () => {
    const entries = Array.from({ length: 12 }).map((_, i) =>
      entry({
        id: `u${i}@ucsd.example`,
        timestamp: `2026-04-15T10:00:${String(i).padStart(2, "0")}.000Z`,
        data: { name: "Alice" },
      }),
    );
    const handler = buildSearchHandler(makeDeps({ onboarding: { "2026-04-15": entries } }));
    const rows = handler("alice", { limit: 5, days: 365 });
    assert.equal(rows.length, 5);
    // Newest-first ordering
    assert.equal(rows[0].id, privateValue("ucsd:645072f908b7ff2e"));
  });

  it("filters to a single workflow when workflow= is passed", () => {
    const bucket = {
      onboarding: {
        "2026-04-15": [entry({ id: privateValue("ucsd:7aec6ca531790983"), data: { name: "Shared" } })],
      },
      separations: {
        "2026-04-15": [entry({ workflow: "separations", id: "DOC-1", data: { name: "Shared" } })],
      },
    };
    const handler = buildSearchHandler(makeDeps(bucket));
    const rows = handler("shared", { workflow: "separations", days: 365 });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].workflow, "separations");
  });

  it("aggregates multiple status rows for the same runId into one (keeps latest)", () => {
    // JSONL is append-only — a single run emits pending, running, done. The
    // search handler should collapse them into a single row with the final
    // status.
    const bucket = {
      onboarding: {
        "2026-04-15": [
          entry({ id: privateValue("ucsd:d584e8c08670091b"), status: "pending", timestamp: "2026-04-15T09:00:00.000Z", data: { name: "Jane" } }),
          entry({ id: privateValue("ucsd:d584e8c08670091b"), status: "running", timestamp: "2026-04-15T09:01:00.000Z", data: { name: "Jane" } }),
          entry({ id: privateValue("ucsd:d584e8c08670091b"), status: "done", timestamp: "2026-04-15T09:02:00.000Z", data: { name: "Jane" } }),
        ],
      },
    };
    const rows = buildSearchHandler(makeDeps(bucket))("jane", { days: 365 });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "done");
    assert.equal(rows[0].lastTs, "2026-04-15T09:02:00.000Z");
  });

  it("collapses retries for the same id into one row showing the latest run", () => {
    // Two runs for the same id (a failed #1, then a successful retry #2).
    // The dropdown should show one row per id, reflecting the latest run's
    // runId + status — duplicates per-doc clutter the dropdown otherwise.
    const bucket = {
      onboarding: {
        "2026-04-15": [
          entry({ id: privateValue("ucsd:d584e8c08670091b"), runId: privateValue("ucsd:d584e8c08670091b") + "#1", status: "failed", timestamp: "2026-04-15T09:00:00.000Z", data: { name: "Jane" } }),
          entry({ id: privateValue("ucsd:d584e8c08670091b"), runId: privateValue("ucsd:d584e8c08670091b") + "#2", status: "done", timestamp: "2026-04-15T09:30:00.000Z", data: { name: "Jane" } }),
        ],
      },
    };
    const rows = buildSearchHandler(makeDeps(bucket))("jane", { days: 365 });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].runId, privateValue("ucsd:d584e8c08670091b") + "#2");
    assert.equal(rows[0].status, "done");
    assert.equal(rows[0].lastTs, "2026-04-15T09:30:00.000Z");
  });

  it("respects the days window (excludes older dates)", () => {
    // Use a synthetic "today" via real today's date so we can be sure the
    // cutoff math works against today's calendar. We pick a date 40 days ago
    // which should always be excluded under the default 30-day window.
    const today = new Date();
    const older = new Date();
    older.setDate(older.getDate() - 40);
    const recent = new Date();
    recent.setDate(recent.getDate() - 5);

    const toDate = (d: Date) => dateLocal(d);
    const toIso = (d: Date) => d.toISOString();

    const bucket = {
      onboarding: {
        [toDate(today)]: [
          entry({ id: privateValue("ucsd:eb3a0f337e858a08"), timestamp: toIso(today), data: { name: "Shared" } }),
        ],
        [toDate(recent)]: [
          entry({ id: privateValue("ucsd:24c004c78b74ab9d"), timestamp: toIso(recent), data: { name: "Shared" } }),
        ],
        [toDate(older)]: [
          entry({ id: privateValue("ucsd:53d79de1f729b1cf"), timestamp: toIso(older), data: { name: "Shared" } }),
        ],
      },
    };
    const rows = buildSearchHandler(makeDeps(bucket))("shared", { days: 30 });
    const ids = rows.map((r) => r.id);
    assert.ok(ids.includes(privateValue("ucsd:eb3a0f337e858a08")));
    assert.ok(ids.includes(privateValue("ucsd:24c004c78b74ab9d")));
    assert.ok(!ids.includes(privateValue("ucsd:53d79de1f729b1cf")));
  });

  it("includes displayStatus for queue/search pills", () => {
    const bucket = {
      "person-lookup": {
        "2026-04-15": [
          entry({
            workflow: "person-lookup",
            id: "Nobody, Jane",
            data: { activeStatus: "not-found", searchName: "Nobody, Jane" },
          }),
        ],
      },
    };
    const rows = buildSearchHandler(makeDeps(bucket))("nobody", { days: 365 });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "done");
    assert.equal(rows[0].displayStatus, "Not found");
  });

  it("includes the date field so the UI can deep-link to that day's tracker", () => {
    const bucket = {
      onboarding: {
        "2026-04-15": [entry({ id: privateValue("ucsd:d584e8c08670091b"), data: { name: "Jane" } })],
      },
    };
    const rows = buildSearchHandler(makeDeps(bucket))("jane", { days: 365 });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].date, "2026-04-15");
  });
});

describe("buildSearchSummary", () => {
  it("prefers __name then name then first+last then id", () => {
    assert.equal(
      buildSearchSummary({
        workflow: "onboarding",
        timestamp: "",
        id: privateValue("ucsd:d584e8c08670091b"),
        status: "done",
        data: { __name: "Jane Smith", firstName: "Jane" },
      }),
      "Jane Smith",
    );
    assert.equal(
      buildSearchSummary({
        workflow: "onboarding",
        timestamp: "",
        id: privateValue("ucsd:d584e8c08670091b"),
        status: "done",
        data: { name: "Jane Smith" },
      }),
      "Jane Smith",
    );
    assert.equal(
      buildSearchSummary({
        workflow: "onboarding",
        timestamp: "",
        id: privateValue("ucsd:d584e8c08670091b"),
        status: "done",
        data: { firstName: "Jane", lastName: "Smith" },
      }),
      "Jane Smith",
    );
  });

  it("falls back to docId / email / emplId before id", () => {
    assert.equal(
      buildSearchSummary({
        workflow: "separations",
        timestamp: "",
        id: "DOC-1",
        status: "done",
        data: { docId: "DOC-99" },
      }),
      "DOC-99",
    );
    assert.equal(
      buildSearchSummary({
        workflow: "onboarding",
        timestamp: "",
        id: "abc",
        status: "done",
        data: { email: privateValue("ucsd:d584e8c08670091b") },
      }),
      privateValue("ucsd:d584e8c08670091b"),
    );
    assert.equal(
      buildSearchSummary({
        workflow: "onboarding",
        timestamp: "",
        id: "abc",
        status: "done",
        data: {},
      }),
      "abc",
    );
  });
});

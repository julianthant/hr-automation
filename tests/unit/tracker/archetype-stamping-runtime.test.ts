import { parseTrackerRow } from "../../_utils/observed-events.js";
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { withTrackedWorkflow } from "@hr-automation/runtime/tracked-workflow";
import { rowsDir } from "@hr-automation/tracker/paths";

describe("withTrackedWorkflow stamps data.archetype on tracker rows", () => {
  it("stamps single archetype by default", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "archetype-"));
    try {
      await withTrackedWorkflow(
        "test-single",
        "id-1",
        async () => {},
        { dir, archetype: "single" },
      );
      const jsonlFile = readdirSync(rowsDir(dir)).find((f) => f.startsWith("test-single-") && f.endsWith(".jsonl"));
      assert.ok(jsonlFile, "should have written a JSONL file");
      const lines = readFileSync(path.join(rowsDir(dir), jsonlFile), "utf-8")
        .trim().split("\n").map(parseTrackerRow);
      assert.ok(lines.length >= 2, "should emit at least pending + done");
      for (const line of lines) {
        assert.equal(line.data?.archetype, "single", `every row should carry archetype=single (got ${JSON.stringify(line.data)})`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

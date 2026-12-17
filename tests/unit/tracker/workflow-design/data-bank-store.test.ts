import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "vitest";
import { workflowEditor } from "@hr-automation/operations/editor";
import { dataBankIndexFile } from "@hr-automation/tracker/paths";

test("the editor reads only its selected index and invokes the source resolver only for an existing index", () => {
  const root = mkdtempSync(join(tmpdir(), "editor-index-"));
  try {
    const index = dataBankIndexFile(root);
    const source = join(root, "example.json");
    const files: string[] = [];
    const editor = workflowEditor(root, path => {
      files.push(path);
      return source;
    });
    assert.equal(editor.bank(), null);
    assert.deepEqual(files, []);
    const bank = { schemaVersion: 1, generatedAt: "2026-01-01", systems: [], workflows: [] };
    mkdirSync(dirname(index), { recursive: true });
    writeFileSync(index, JSON.stringify(bank));
    writeFileSync(source, JSON.stringify({ ...bank, generatedAt: "2026-01-02" }));
    assert.equal(editor.bank()?.generatedAt, "2026-01-02");
    assert.deepEqual(files, [index]);
    assert.deepEqual(workflowEditor(root).bank(), bank);
    writeFileSync(index, "{}");
    assert.equal(workflowEditor(root).bank(), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

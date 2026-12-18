import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { test } from "vitest";
import { appendRow, parseDepartmentNumber, type ColumnDef } from "@hr-automation/services/workbooks/spreadsheet";

test("appends rows to a dated sheet without duplicating the header", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "workbook-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "records.xlsx");
  const columns: ColumnDef[] = [{ header: "Department", key: "dept", width: 20 }];
  await appendRow(file, columns, { dept: "North" });
  await appendRow(file, columns, { dept: "South" });
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  assert.equal(book.worksheets.length, 1);
  const [sheet] = book.worksheets;
  assert.match(sheet.name, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(sheet.rowCount, 3);
  assert.deepEqual(["A1", "A2", "A3"].map(key => sheet.getCell(key).value), ["Department", "North", "South"]);
});

test("uses the final parenthesized department number and preserves leading zeroes", () => {
  assert.equal(parseDepartmentNumber("District (1234) Team (00123)"), "00123");
  assert.equal(parseDepartmentNumber("Team 1234 (12)"), null);
});

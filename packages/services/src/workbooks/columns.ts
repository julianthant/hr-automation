import type ExcelJS from "exceljs";

export function columnLookup(row: ExcelJS.Row, cellToString: (value: unknown) => string) {
  const headers: string[] = [];
  row.eachCell({ includeEmpty: true }, cell => {
    headers.push(cellToString(cell.value).trim());
  });
  return (pattern: RegExp) => headers.findIndex(header => pattern.test(header)) + 1;
}

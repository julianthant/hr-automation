import { log } from "@hr-automation/tracker/log";
import { dateLocal } from "@hr-automation/tracker/jsonl";

export interface ColumnDef {
  header: string;
  key: string;
  width: number;
}

export async function appendRow(
  filePath: string,
  columns: ColumnDef[],
  data: Record<string, string>,
): Promise<void> {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();

  try {
    await workbook.xlsx.readFile(filePath);
  } catch {
    log.debug("Workbook could not be opened, starting a new workbook");
  }

  const today = dateLocal();
  let sheet = workbook.getWorksheet(today);

  if (!sheet) {
    sheet = workbook.addWorksheet(today);
    sheet.columns = columns;
    sheet.getRow(1).font = { bold: true };
  } else {
    for (let i = 0; i < columns.length; i++) {
      const col = sheet.getColumn(i + 1);
      col.key = columns[i].key;
    }
  }

  sheet.addRow(data);
  await workbook.xlsx.writeFile(filePath);
}

export function parseDepartmentNumber(deptText: string): string | null {
  const matches = [...deptText.matchAll(/\((\d{4,6})\)/g)];
  return matches.length > 0 ? matches[matches.length - 1][1] : null;
}

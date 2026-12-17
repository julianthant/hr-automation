import { statSync } from "node:fs";
import { resolve } from "node:path";
import { PATHS } from "../../config.js";

const hint = "Set paths.i9ActionHistoryPath or HRAUTO_I9_ACTION_HISTORY to an accessible .xlsx file.";

export function actionHistoryFile(input = PATHS.i9ActionHistoryPath) {
  if (!input || !input.toLowerCase().endsWith(".xlsx")) throw new Error("I-9 Action History roster missing or invalid. " + hint);
  try {
    const path = resolve(input);
    const stat = statSync(path);
    if (stat.isFile()) return { path, mtimeMs: stat.mtimeMs };
  } catch {
    throw new Error("I-9 Action History roster missing or inaccessible. " + hint);
  }
  throw new Error("I-9 Action History roster missing. " + hint);
}

export async function readActionHistoryWorkbook(path: string) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(path);
    return wb;
  } catch {
    throw new Error("Cannot read I-9 Action History workbook. " + hint);
  }
}

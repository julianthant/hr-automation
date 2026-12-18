import { existsSync, readFileSync } from "node:fs";
import { log } from "../log.js";
import { dataBankIndexFile } from "../paths.js";
import type { DataBank } from "@hr-automation/domain/workflow-design/data-bank";
import { DataBankSchema } from "./schema.js";

export function readDataBank(repoRoot: string, resolveIndex?: (path: string) => string): DataBank | null {
  const tracked = dataBankIndexFile(repoRoot);
  if (!existsSync(tracked)) return null;
  const file = resolveIndex ? resolveIndex(tracked) : tracked;
  try {
    const parsed = DataBankSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    if (!parsed.success) {
      log.warn(
        `data bank invalid; ignoring (${parsed.error.issues.map((i) => i.message).join("; ")})`,
      );
      return null;
    }
    return parsed.data as DataBank;
  } catch (err) {
    log.warn(`data bank unreadable; ignoring (${String(err)})`);
    return null;
  }
}

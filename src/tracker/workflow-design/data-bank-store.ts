import { existsSync, readFileSync } from "node:fs";
import { readPrivateIfListed } from "../../private-data.js";
import { log } from "@hr-automation/tracker/log";
import { dataBankIndexFile } from "@hr-automation/tracker/paths";
import type { DataBank } from "../../domain/workflow-design/data-bank.js";
import { DataBankSchema } from "./schema.js";

declare const __HRAUTO_STAGED__: boolean;

/**
 * Read the assembled Data Bank (`config/workflow-design/data-bank/index.json`) —
 * the palette + per-workflow automation the Workflow Graph Editor loads. Built
 * by `npm run data-bank:build` from the mined fragments. Fail-soft on a missing
 * or unreadable file (the editor degrades to no palette rather than erroring).
 */
export function readDataBank(repoRoot: string): DataBank | null {
  const tracked = dataBankIndexFile(repoRoot);
  if (!existsSync(tracked)) return null;
  const file = typeof __HRAUTO_STAGED__ !== "undefined" ? tracked : readPrivateIfListed(tracked);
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

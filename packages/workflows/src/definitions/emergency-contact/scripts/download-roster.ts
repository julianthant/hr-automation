/**
 * Standalone CLI wrapper for downloadSharePointFile().
 *
 * Usage:
 *   tsx --env-file=.env src/workflows/emergency-contact/scripts/download-roster.ts "<sharepoint-url>"
 *
 * Saves to data/rosters/<timestamp>-<filename>.xlsx.
 * For workflow integration, import downloadSharePointFile from
 * src/workflows/sharepoint-download (this is the canonical location).
 */
import { downloadSharePointFile } from "../../sharepoint-download/index.js";
import { ROSTERS_DIR } from "../config.js";
import { validateEnv } from "@hr-automation/platform/credentials";
import { log } from "@hr-automation/tracker/log";

const url = process.argv[2];
if (!url) {
  console.error('Usage: download-sharepoint-roster "<sharepoint-url>"');
  process.exit(1);
}

validateEnv();

downloadSharePointFile({
  url,
  outDir: ROSTERS_DIR,
})
  .then((savedPath) => {
    log.success(`Done: ${savedPath}`);
    process.exit(0);
  })
  .catch((e) => {
    log.error(`SharePoint download failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });

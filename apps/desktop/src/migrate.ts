import { preview } from "./migration/legacy.js";
import { applyMigration, rollback } from "./migration/migration.js";
import { ProfileError, requireProfile } from "@hr-automation/platform/profile";

function describe(plan: ReturnType<typeof preview>) {
  const { report, token } = plan;
  return [
    "Read-only preview. No files changed.",
    "Settings found: " + report.configured + ". URL and feature overrides require manual review.",
    "Database found: " + report.database + ". Offline terminal runs: " + report.runs + ". The new queue starts empty.",
    "Roster candidates: " + report.rosters + ". Missing configured inputs: " + report.missing + ". Reconnect roster downloads manually.",
    "I-9 workbook found: " + report.workbook + ". Existing output folders: " + report.outputs + ". Verify locations and deployment overrides.",
    "Browser profiles detected: " + report.browsers + ". Sign in again and provision credentials and Duo separately.",
    "Keep the original installation and evidence. Only validated preferences, file references and terminal summaries migrate.",
    "Confirmation token: " + token,
  ].join("\n");
}

async function migrate() {
  const env = process.env;
  const data = env.HRAUTO_DESKTOP_DATA;
  const home = env.MIGRATION_HOME;
  const source = env.MIGRATION_SOURCE;
  const token = env.MIGRATION_TOKEN ?? "";
  const mode = env.MIGRATION_MODE;
  const program = process.cwd();
  const invalid = "Use Migrate.exe with an explicit source and preview token.";
  requireProfile(home && data && (mode === "preview" || /^[a-f0-9]{64}$/.test(token)), invalid);
  if (mode === "rollback") {
    rollback(data, program, token);
    return "Unlaunched migration withdrawn. Backup and withdrawn files retained.";
  }
  requireProfile(source && (mode === "preview" || mode === "apply"), invalid);
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    requireProfile(Buffer.isBuffer(chunk), "Expected a binary offline snapshot.");
    chunks.push(chunk);
  }
  const database = Buffer.concat(chunks);
  requireProfile(database.length === Number(env.MIGRATION_BYTES), "Incomplete offline snapshot. Check database access.");
  const locations = { source, data, home, program, drives: env.MIGRATION_DRIVES };
  if (mode === "preview") return describe(preview(locations, database));
  const parent = process.ppid;
  applyMigration(locations, database, token, () => process.kill(parent, 0));
  return "Migration completed. Backup verified. Review settings and manual inputs before starting work.";
}

try {
  process.stdout.write(await migrate() + "\n");
} catch (error) {
  const message = error instanceof ProfileError ? error.message :
    "Migration stopped. Check local paths, permissions, database integrity and settings. Preserve any recovery folders.";
  process.stderr.write(message + "\n");
  process.exitCode = 1;
}

import ExcelJS from "exceljs";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const sidecar = join(here, "e2e-roster-identities.json");
const out = process.argv[2] ?? join(here, "e2e-fixture-roster.xlsx");

if (!existsSync(sidecar)) {
  console.error(
    `[make-e2e-roster] missing ${sidecar}\n` +
      `Use a JSON array of synthetic identities with eid and name. ` +
      `See docs/engineering/workspaces.md#offline-test-data.`,
  );
  process.exit(1);
}

const identities = JSON.parse(readFileSync(sidecar, "utf8"));
if (!Array.isArray(identities) || identities.length === 0) {
  console.error(`[make-e2e-roster] ${sidecar} must be a non-empty array of identities`);
  process.exit(1);
}

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Roster");
ws.addRow(["UCPath ID", "Name", "Street", "City", "State", "Zip"]);
for (const p of identities) {
  ws.addRow([
    p.eid,
    p.name,
    p.street ?? "123 E2E Way",
    p.city ?? "San Diego",
    p.state ?? "CA",
    p.zip ?? "92093",
  ]);
}
await wb.xlsx.writeFile(out);
console.log("wrote", out, "rows:", identities.length);

import { toJSONSchema } from "zod/v4";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMainModule } from "../main-module.js";

import "@hr-automation/workflows/comp-update";
import { CompUpdateInputSchema } from "@hr-automation/contracts/inputs/comp-update";
import { SalaryCostTransferInputSchema } from "@hr-automation/contracts/inputs/salary-cost-transfer";
import "@hr-automation/workflows/crm-doc-download";
import { CrmDocDownloadInputSchema } from "@hr-automation/contracts/inputs/crm-doc-download";
import * as emergencyContact from "@hr-automation/workflows/emergency-contact";
import * as oldKronosReports from "@hr-automation/workflows/old-kronos-reports";
import * as onboarding from "@hr-automation/workflows/onboarding";
import "@hr-automation/workflows/oath-signature";
import { OathSignatureInputSchema } from "@hr-automation/contracts/inputs/oath-signature";
import * as oathUpload from "@hr-automation/workflows/oath-upload";
import "@hr-automation/workflows/person-lookup";
import { PersonLookupItemSchema } from "@hr-automation/contracts/inputs/person-lookup";
import "@hr-automation/workflows/process-eid";
import { ProcessEidInputSchema } from "@hr-automation/contracts/inputs/process-eid";
import * as separations from "@hr-automation/workflows/separations";
import { SeparationDataSchema } from "@hr-automation/workflows/separations/schema";
import "@hr-automation/workflows/work-study";
import { WorkStudyInputSchema } from "@hr-automation/contracts/inputs/work-study";

void separations;

interface SchemaEntry {
  workflowName: string;
  schema: Parameters<typeof toJSONSchema>[0];
}

type AnySchema = SchemaEntry["schema"];

const SCHEMA_REGISTRY: SchemaEntry[] = [
  { workflowName: "comp-update", schema: CompUpdateInputSchema as unknown as AnySchema },
  { workflowName: "crm-doc-download", schema: CrmDocDownloadInputSchema as unknown as AnySchema },
  { workflowName: "emergency-contact", schema: emergencyContact.BatchSchema as unknown as AnySchema },
  { workflowName: "kronos-reports", schema: oldKronosReports.KronosInputSchema as unknown as AnySchema },
  { workflowName: "oath-signature", schema: OathSignatureInputSchema as unknown as AnySchema },
  { workflowName: "oath-upload", schema: oathUpload.OathUploadInputSchema as unknown as AnySchema },
  { workflowName: "onboarding", schema: onboarding.EmployeeDataSchema as unknown as AnySchema },
  { workflowName: "person-lookup", schema: PersonLookupItemSchema as unknown as AnySchema },
  { workflowName: "process-eid", schema: ProcessEidInputSchema as unknown as AnySchema },
  { workflowName: "separations", schema: SeparationDataSchema as unknown as AnySchema },
  { workflowName: "work-study", schema: WorkStudyInputSchema as unknown as AnySchema },
  { workflowName: "salary-cost-transfer", schema: SalaryCostTransferInputSchema as unknown as AnySchema },
];

export interface ExportResult {
  workflowName: string;
  outputPath: string;
}

export function exportSchemas(outDir: string): ExportResult[] {
  mkdirSync(outDir, { recursive: true });

  const results: ExportResult[] = [];
  for (const entry of SCHEMA_REGISTRY) {
    const jsonSchema = toJSONSchema(entry.schema, { unrepresentable: "any" });
    const outputPath = path.join(outDir, `${entry.workflowName}.schema.json`);
    writeFileSync(outputPath, JSON.stringify(jsonSchema, null, 2) + "\n", "utf-8");
    results.push({ workflowName: entry.workflowName, outputPath });
  }
  return results;
}

if (isMainModule(import.meta.url)) {
  const outDir = path.resolve(process.cwd(), "generated", "schemas");
  const results = exportSchemas(outDir);
  for (const r of results) {
    process.stdout.write(`  ${r.workflowName} -> ${path.relative(process.cwd(), r.outputPath)}\n`);
  }
  process.stdout.write(`Wrote ${results.length} schemas to ${path.relative(process.cwd(), outDir)}/\n`);
}

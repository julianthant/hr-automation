// Export each workflow's Zod input schema as a JSON Schema file in
// `generated/schemas/`.
//
// Usage:
//   npm run schemas:export
//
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
// separations/index.ts only re-exports helpers, not the schema itself — pull
// the schema from the underlying module directly.
import { SeparationDataSchema } from "@hr-automation/workflows/separations/schema";
import "@hr-automation/workflows/work-study";
import { WorkStudyInputSchema } from "@hr-automation/contracts/inputs/work-study";

// Side-effect import kept for symmetry with other workflows (registers the
// separations workflow via `defineWorkflow`).
void separations;

/**
 * One entry per workflow. Each entry names the on-disk workflow ID (used for
 * the output filename) and the Zod schema to convert.
 *
 * The workflow name matches the registry key (e.g. `"kronos-reports"` for the
 * old-kronos-reports directory — same mismatch that exists in the kernel
 * registration).
 */
interface SchemaEntry {
  workflowName: string;
  // Zod v4 schemas are typed strictly; toJSONSchema accepts `ZodType<unknown>`.
  // Using `unknown` at the entry level avoids propagating TData generics.
  schema: Parameters<typeof toJSONSchema>[0];
}

// Avoid literal `as any` — cast lives in one place so any future breakage is
// localized + greppable.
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

/**
 * Convert each Zod schema to JSON Schema and write to `<outDir>/<name>.schema.json`.
 *
 * Exported so tests can point it at a tmp dir without touching the real
 * `generated/schemas/` directory.
 */
export function exportSchemas(outDir: string): ExportResult[] {
  mkdirSync(outDir, { recursive: true });

  const results: ExportResult[] = [];
  for (const entry of SCHEMA_REGISTRY) {
    // unrepresentable: "any" lets schemas with `.transform()` (e.g.
    // emergency-contact's same-address-when-null) export cleanly — the
    // transform output becomes a permissive `{}` in the JSON Schema, which
    // matches our intent (the transform is post-parse semantics, not a
    // structural constraint).
    const jsonSchema = toJSONSchema(entry.schema, { unrepresentable: "any" });
    const outputPath = path.join(outDir, `${entry.workflowName}.schema.json`);
    writeFileSync(outputPath, JSON.stringify(jsonSchema, null, 2) + "\n", "utf-8");
    results.push({ workflowName: entry.workflowName, outputPath });
  }
  return results;
}

// CLI entry point — skipped when the file is imported (tests only import the
// exported `exportSchemas` function).
if (isMainModule(import.meta.url)) {
  const outDir = path.resolve(process.cwd(), "generated", "schemas");
  const results = exportSchemas(outDir);
  for (const r of results) {
    process.stdout.write(`  ${r.workflowName} -> ${path.relative(process.cwd(), r.outputPath)}\n`);
  }
  process.stdout.write(`Wrote ${results.length} schemas to ${path.relative(process.cwd(), outDir)}/\n`);
}

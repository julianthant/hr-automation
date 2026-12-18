import { z } from "zod/v4";
import fs from "node:fs";
import { parse as parseYaml } from "yaml";

export const AddressSchema = z.object({
  street: z.string().min(1).nullable().optional(),
  city: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
  zip: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
});
export type Address = z.infer<typeof AddressSchema>;

export const EmployeeSchema = z.object({
  name: z.string().min(1),
  employeeId: z.string().regex(/^\d{5,}$/, "Employee ID must be numeric (5+ digits)"),
  pid: z.string().nullable().optional(),
  jobTitle: z.string().nullable().optional(),
  workLocation: z.string().nullable().optional(),
  supervisor: z.string().nullable().optional(),
  workEmail: z.string().nullable().optional(),
  personalEmail: z.string().nullable().optional(),
  homeAddress: AddressSchema.nullable().optional(),
  homePhone: z.string().nullable().optional(),
  cellPhone: z.string().nullable().optional(),
});
export type Employee = z.infer<typeof EmployeeSchema>;

export const EmergencyContactSchema = z
  .object({
    name: z.string().min(1),
    relationship: z.string().min(1),
    primary: z.boolean().default(true),
    sameAddressAsEmployee: z.boolean(),
    address: AddressSchema.nullable().optional(),
    cellPhone: z.string().nullable().optional(),
    homePhone: z.string().nullable().optional(),
    workPhone: z.string().nullable().optional(),
  })
  .transform((c) => {
    if (c.sameAddressAsEmployee === false && (c.address === null || c.address === undefined)) {
      return { ...c, sameAddressAsEmployee: true };
    }
    return c;
  });
export type EmergencyContact = z.infer<typeof EmergencyContactSchema>;

export const RecordSchema = z.object({
  sourcePage: z.number().int().positive(),
  dryRun: z.boolean().optional(),
  employee: EmployeeSchema,
  emergencyContact: EmergencyContactSchema,
  notes: z.array(z.string()).default([]),
});
export type EmergencyContactRecord = z.infer<typeof RecordSchema>;

export const BatchSchema = z.object({
  pdfPath: z.string().min(1),
  batchName: z.string().min(1),
  records: z.array(RecordSchema).min(1),
});
export type EmergencyContactBatch = z.infer<typeof BatchSchema>;

export function loadBatch(yamlPath: string): EmergencyContactBatch {
  if (!fs.existsSync(yamlPath)) {
    throw new Error(`Batch file not found: ${yamlPath}`);
  }
  const raw = fs.readFileSync(yamlPath, "utf-8");
  const parsed: unknown = parseYaml(raw);
  const result = BatchSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("\n  ");
    throw new Error(`Batch YAML is invalid:\n  ${issues}`);
  }
  return result.data;
}

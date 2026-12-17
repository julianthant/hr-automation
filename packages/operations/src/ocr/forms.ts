import { listFormTypes, type FormTypeListing } from "@hr-automation/workflows/forms/registry";

// ─── GET /api/ocr/forms ──────────────────────────────────────

export function buildOcrFormsHandler(): () => FormTypeListing[] {
  return () => listFormTypes();
}

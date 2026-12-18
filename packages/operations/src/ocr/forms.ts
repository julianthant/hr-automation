import { listFormTypes, type FormTypeListing } from "@hr-automation/workflows/forms/registry";

export function buildOcrFormsHandler(): () => FormTypeListing[] {
  return () => listFormTypes();
}

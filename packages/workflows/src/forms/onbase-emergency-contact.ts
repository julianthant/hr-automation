import { normalizeUcpathEmployeeId } from "@hr-automation/domain/identity/eid";
import type { OcrFormSpec } from "@hr-automation/contracts/ocr/form";
import type { OnbaseInput } from "../definitions/onbase/schema.js";
import {
  ONBASE_EC_DOCUMENT_TYPE,
  ONBASE_EC_DOCUMENT_NAME,
} from "@hr-automation/systems/onbase";
import {
  emergencyContactOcrFormSpec,
  type PermissiveRecord,
  type PreviewRecord,
} from "./emergency-contact.js";

function splitOcrName(full: string): { lastName?: string; firstName?: string } {
  const trimmed = (full ?? "").trim();
  if (!trimmed) return {};
  const comma = trimmed.indexOf(",");
  if (comma >= 0) {
    const last = trimmed.slice(0, comma).trim();
    const first = trimmed.slice(comma + 1).trim();
    return {
      ...(last ? { lastName: last } : {}),
      ...(first ? { firstName: first } : {}),
    };
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return { lastName: parts[0] };
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1] };
}

export const onbaseEmergencyContactOcrFormSpec: OcrFormSpec<
  PermissiveRecord,
  PreviewRecord,
  OnbaseInput
> = {
  ...emergencyContactOcrFormSpec,
  get prompt(): string {
    return emergencyContactOcrFormSpec.prompt;
  },
  formType: "onbase-emergency-contact",
  label: "OnBase Emergency Contact",
  description:
    "UCSD R&R Emergency Contact forms imported into OnBase (X_HR_Emergency Contact). Approves into the onbase daemon.",

  approveTo: {
    workflow: "onbase",
    deriveInput(record, ctx): OnbaseInput {
      const eid = normalizeUcpathEmployeeId(record.employee.employeeId);
      const fullName = record.employee.name ?? "";
      const { lastName, firstName } = splitOcrName(fullName);
      return {
        ucpathId: eid,
        sourcePage: record.sourcePage,
        pdfFileId: ctx.pdfFileId ?? "",
        ...(ctx.pdfOriginalName ? { pdfOriginalName: ctx.pdfOriginalName } : {}),
        documentType: ONBASE_EC_DOCUMENT_TYPE,
        documentName: ONBASE_EC_DOCUMENT_NAME,
        ...(fullName ? { employeeName: fullName } : {}),
        ...(lastName ? { lastName } : {}),
        ...(firstName ? { firstName } : {}),
      };
    },
    deriveItemId(_record, parentRunId, index): string {
      return `ocr-onbase-${parentRunId}-r${index}`;
    },
    canFanOut: emergencyContactOcrFormSpec.approveTo!.canFanOut,
  },

};

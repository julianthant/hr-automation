export interface OnbaseDocumentType {
  docType: string;
  group: "Payroll Records" | "Personnel Records";
  formType?: string;
}

export const ONBASE_EMERGENCY_CONTACT_DOC_TYPE = "X_HR_Emergency Contact";
export const ONBASE_EMERGENCY_CONTACT_FORM_TYPE = "onbase-emergency-contact";

export const ONBASE_DOCUMENT_TYPES: readonly OnbaseDocumentType[] = [
  { docType: "X_HR_Benefits", group: "Payroll Records" },
  { docType: "X_HR_Taxes", group: "Payroll Records" },
  { docType: "X_HR_Awards and Honors", group: "Personnel Records" },
  { docType: "X_HR_Certifications and Licenses", group: "Personnel Records" },
  { docType: "X_HR_Disciplinary", group: "Personnel Records" },
  { docType: "X_HR_Education", group: "Personnel Records" },
  {
    docType: ONBASE_EMERGENCY_CONTACT_DOC_TYPE,
    group: "Personnel Records",
    formType: ONBASE_EMERGENCY_CONTACT_FORM_TYPE,
  },
  { docType: "X_HR_Employee Relations", group: "Personnel Records" },
  { docType: "X_HR_General Correspondence", group: "Personnel Records" },
  { docType: "X_HR_Hiring", group: "Personnel Records" },
  { docType: "X_HR_Job Description", group: "Personnel Records" },
  { docType: "X_HR_Labor Relations", group: "Personnel Records" },
  { docType: "X_HR_Leaves", group: "Personnel Records" },
  { docType: "X_HR_Miscellaneous", group: "Personnel Records" },
  { docType: "X_HR_Performance Evaluations", group: "Personnel Records" },
  { docType: "X_HR_Personnel Document", group: "Personnel Records" },
  { docType: "X_HR_Salary", group: "Personnel Records" },
  { docType: "X_HR_Separation", group: "Personnel Records" },
  { docType: "X_HR_Service Credit", group: "Personnel Records" },
  { docType: "X_HR_Staff Volunteers", group: "Personnel Records" },
  { docType: "X_HR_Telecommuting", group: "Personnel Records" },
  { docType: "X_HR_Timekeeping", group: "Personnel Records" },
  { docType: "X_HR_Training", group: "Personnel Records" },
  { docType: "X_HR_Work Schedule", group: "Personnel Records" },
];

export function isOnbaseDocTypeWired(docType: string): boolean {
  return Boolean(ONBASE_DOCUMENT_TYPES.find((d) => d.docType === docType)?.formType);
}

export function onbaseDocTypeFormType(docType: string): string | undefined {
  return ONBASE_DOCUMENT_TYPES.find((d) => d.docType === docType)?.formType;
}

export function onbaseDocTypeLabel(docType: string): string {
  return docType.replace(/^X_HR_/, "");
}

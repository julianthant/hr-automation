import { onbaseDocTypeFormType } from "@/lib/onbase-document-types";

export function resolveOnbaseModalFormType(opts: {
  open: boolean;
  showOnbaseDocType: boolean;
  onbaseDocType: string;
}): { apply: boolean; formType: string | null } {
  if (!opts.showOnbaseDocType || !opts.open) {
    return { apply: false, formType: null };
  }
  return { apply: true, formType: onbaseDocTypeFormType(opts.onbaseDocType) ?? null };
}

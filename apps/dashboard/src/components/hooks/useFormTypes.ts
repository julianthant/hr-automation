import type { HotImportMeta } from "@/lib/hot-import-meta.js";
import { createCachedResource } from "./resource-factory";

export interface FormTypeOption {
  formType: string;
  label: string;
  description: string;
  rosterMode: "required" | "optional";
  hasApproveFanOut?: boolean;
}

const resource = createCachedResource<FormTypeOption[]>({
  fetcher: async (signal) => {
    const resp = await fetch("/api/ocr/forms", { signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as FormTypeOption[];
  },
  fallback: [],
});

(import.meta as HotImportMeta).hot?.dispose(resource.dispose);

export function formTypeHasApproveFanOut(formType: string | undefined): boolean {
  if (!formType) return false;
  const cache = resource.peek();
  if (cache === null) return false;
  return cache.some((f) => f.formType === formType && f.hasApproveFanOut === true);
}

export function prefetchFormTypes(): void {
  resource.prefetch();
}

export function refreshFormTypes(): void {
  resource.refresh();
}

export function useFormTypes(revalidate = false): FormTypeOption[] | null {
  return resource.useResource(revalidate);
}

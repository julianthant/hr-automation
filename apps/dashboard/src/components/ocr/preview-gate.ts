export type PreviewPageStatus = "loading" | "ok" | "error";

export interface PreviewApprovalGateInput {
  requiredPages: number[];
  sourcePageCount?: number;
  previewStatusByPage: Record<number, PreviewPageStatus | undefined>;
  selectedCount: number;
}

export interface PreviewApprovalGate {
  blocked: boolean;
  approveVisible: boolean;
  reason: string;
  loadedCount: number;
  totalCount: number;
  pendingPages: number[];
  failedPages: number[];
}

function uniqueSortedPages(pages: number[], pageCount?: number): number[] {
  if (pageCount !== undefined && (!Number.isSafeInteger(pageCount) || pageCount < 1)) return [];
  const unique = new Set<number>();
  for (const page of pages) {
    if (!Number.isSafeInteger(page) || page < 1 || (pageCount !== undefined && page > pageCount)) return [];
    unique.add(page);
  }
  return [...unique].sort((a, b) => a - b);
}

function formatPages(pages: number[]): string {
  if (pages.length <= 3) return pages.join(", ");
  return `${pages.slice(0, 3).join(", ")} +${pages.length - 3} more`;
}

export function derivePreviewApprovalGate(input: PreviewApprovalGateInput): PreviewApprovalGate {
  const requiredPages = uniqueSortedPages(input.requiredPages, input.sourcePageCount);
  const failedPages = requiredPages.filter((page) => input.previewStatusByPage[page] === "error");
  const pendingPages = requiredPages.filter((page) => input.previewStatusByPage[page] !== "ok" && input.previewStatusByPage[page] !== "error");
  const loadedCount = requiredPages.length - failedPages.length - pendingPages.length;

  if (!Number.isSafeInteger(input.selectedCount) || input.selectedCount <= 0) {
    return {
      blocked: true,
      approveVisible: false,
      reason: "Select at least one reviewed record before approving.",
      loadedCount,
      totalCount: requiredPages.length,
      pendingPages,
      failedPages,
    };
  }

  if (requiredPages.length === 0) {
    return {
      blocked: true,
      approveVisible: false,
      reason: "Source preview is not available for this OCR row.",
      loadedCount,
      totalCount: 0,
      pendingPages: [],
      failedPages: [],
    };
  }

  if (failedPages.length > 0) {
    return {
      blocked: true,
      approveVisible: false,
      reason: `Preview failed for page ${formatPages(failedPages)}. Open the page URL or retry OCR before approving.`,
      loadedCount,
      totalCount: requiredPages.length,
      pendingPages,
      failedPages,
    };
  }

  if (pendingPages.length > 0) {
    return {
      blocked: true,
      approveVisible: false,
      reason: `Review source preview before approving (${loadedCount}/${requiredPages.length} page${requiredPages.length === 1 ? "" : "s"} loaded).`,
      loadedCount,
      totalCount: requiredPages.length,
      pendingPages,
      failedPages,
    };
  }

  return {
    blocked: false,
    approveVisible: true,
    reason: "",
    loadedCount,
    totalCount: requiredPages.length,
    pendingPages: [],
    failedPages: [],
  };
}

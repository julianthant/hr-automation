import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { PdfPagePreview } from "@/components/shared/PdfPagePreview";
import { PrepReviewPageLayout } from "./PrepReviewPageLayout";

export interface PrepReviewMultiPairProps {
  workflow: string;
  parentRunId: string;
  page: number;
  fileId?: string;
  formCards: ReactNode[];
  titleBar?: ReactNode;
  onAddRow?: (page: number) => void;
  onPreviewStatusChange?: (page: number, status: "loading" | "ok" | "error") => void;
  eagerLoadPreview?: boolean;
}

export function PrepReviewMultiPair({
  workflow,
  parentRunId,
  page,
  fileId,
  formCards,
  titleBar,
  onAddRow,
  onPreviewStatusChange,
  eagerLoadPreview,
}: PrepReviewMultiPairProps) {
  const cards: ReactNode[] = [
    ...formCards,
    ...(onAddRow
      ? [
          <button
            key="add-row"
            type="button"
            onClick={() => onAddRow(page)}
            className="inline-flex h-7 w-fit items-center gap-1.5 self-start rounded-md border border-dashed border-border px-3 text-xs text-muted-foreground hover:bg-muted"
          >
            <Plus className="h-3 w-3" />
            Add row to this page
          </button>,
        ]
      : []),
  ];

  return (
    <PrepReviewPageLayout
      sticky
      title={titleBar}
      pdfPreview={
        <PdfPagePreview
          workflow={workflow}
          parentRunId={parentRunId}
          page={page}
          fileId={fileId}
          onStatusChange={onPreviewStatusChange}
          eagerLoad={eagerLoadPreview}
        />
      }
      formCards={cards}
    />
  );
}

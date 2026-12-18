import type { ReactNode } from "react";
import { PdfPagePreview } from "@/components/shared/PdfPagePreview";
import { PrepReviewPageLayout } from "./PrepReviewPageLayout";

export interface PrepReviewPairProps {
  workflow: string;
  parentRunId: string;
  page: number;
  fileId?: string;
  formCard: ReactNode;
  titleBar?: ReactNode;
  screenshotStrip?: ReactNode;
  onPreviewStatusChange?: (page: number, status: "loading" | "ok" | "error") => void;
  eagerLoadPreview?: boolean;
}

export function PrepReviewPair({
  workflow,
  parentRunId,
  page,
  fileId,
  formCard,
  titleBar,
  screenshotStrip,
  onPreviewStatusChange,
  eagerLoadPreview,
}: PrepReviewPairProps) {
  return (
    <PrepReviewPageLayout
      title={titleBar}
      screenshotStrip={screenshotStrip}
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
      formCards={formCard}
    />
  );
}

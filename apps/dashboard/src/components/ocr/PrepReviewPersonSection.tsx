import type { ReactNode } from "react";
import { PdfPagePreview } from "@/components/shared/PdfPagePreview";
import type { I9SectionPage } from "./i9-person-groups";

export interface PrepReviewPersonSectionProps {
  workflow: string;
  parentRunId: string;
  pages: I9SectionPage[];
  fileId?: string;
  formCard: ReactNode;
  onPreviewStatusChange?: (page: number, status: "loading" | "ok" | "error") => void;
  eagerLoadPreview?: boolean;
}

export function PrepReviewPersonSection({
  workflow,
  parentRunId,
  pages,
  fileId,
  formCard,
  onPreviewStatusChange,
  eagerLoadPreview,
}: PrepReviewPersonSectionProps) {
  return (
    <div className="prep-page">
      <div className="prep-columns">
        <div className="flex flex-col gap-3 self-start">
          {pages.map(({ page, label }) => (
            <figure key={page} className="flex flex-col gap-1">
              <figcaption className="text-xs font-medium text-muted-foreground">
                {label} — page {page}
              </figcaption>
              <PdfPagePreview
                workflow={workflow}
                parentRunId={parentRunId}
                page={page}
                fileId={fileId}
                onStatusChange={onPreviewStatusChange}
                eagerLoad={eagerLoadPreview}
              />
            </figure>
          ))}
        </div>
        <div className="prep-sticky self-start">{formCard}</div>
      </div>
    </div>
  );
}

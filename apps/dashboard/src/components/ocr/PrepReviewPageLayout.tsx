import type { ReactNode } from "react";

export interface PrepReviewPageLayoutProps {
  pdfPreview: ReactNode;
  sticky?: boolean;
  formCards: ReactNode | ReactNode[];
  title?: ReactNode;
  screenshotStrip?: ReactNode;
}

function normalizeFormCards(formCards: ReactNode | ReactNode[]): ReactNode[] {
  return Array.isArray(formCards) ? formCards : [formCards];
}

export function PrepReviewPageLayout({
  pdfPreview,
  sticky = false,
  formCards,
  title,
  screenshotStrip,
}: PrepReviewPageLayoutProps) {
  const cards = normalizeFormCards(formCards);
  const pdfColumnClass = sticky ? "prep-sticky self-start" : "self-start";
  const stackForm = sticky || cards.length > 1;

  return (
    <div className="prep-page">
      {title ? (
        <div className="mb-3 rounded-lg border border-border bg-card px-4 py-3">
          {title}
        </div>
      ) : null}
      {screenshotStrip ? (
        <div className="mb-3 rounded-lg border border-border bg-card px-4 py-3">
          {screenshotStrip}
        </div>
      ) : null}
      <div className="prep-columns">
        <div className={pdfColumnClass}>{pdfPreview}</div>
        <div className={stackForm ? "flex flex-col gap-3" : undefined}>
          {cards.map((card, i) => (
            <div key={i}>{card}</div>
          ))}
        </div>
      </div>
    </div>
  );
}

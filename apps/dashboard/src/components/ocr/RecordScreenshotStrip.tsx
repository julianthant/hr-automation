import { useMemo, useState } from "react";
import {
  useRunScreenshots,
  type ScreenshotEntry,
} from "@/components/hooks/useRunScreenshots";
import { ScreenshotCard } from "@/components/log-panel/ScreenshotCard";
import { ScreenshotLightbox, type LightboxItem } from "@/components/log-panel/ScreenshotLightbox";

export interface RecordScreenshotStripProps {
  ocrRunId: string;
  recordIndex: number;
  formKind: string;
  runFormType: "verify" | "oath" | "emergency-contact" | "i9";
  refreshKey: number;
}

export function RecordScreenshotStrip({
  ocrRunId,
  recordIndex,
  formKind,
  runFormType,
  refreshKey,
}: RecordScreenshotStripProps) {
  const personPrefix =
    runFormType === "oath"
      ? "ocr-oath"
      : runFormType === "emergency-contact"
        ? "ocr-ec"
        : runFormType === "i9"
          ? "ocr-i9"
          : "ocr-verify";
  const personItemId = ocrRunId ? `${personPrefix}-${ocrRunId}-r${recordIndex}` : null;
  const i9ItemId =
    ocrRunId && runFormType === "verify" && formKind === "oath"
      ? `ocr-verify-i9-${ocrRunId}-r${recordIndex}`
      : null;

  const { entries: personEntries } = useRunScreenshots(
    "person-lookup",
    personItemId,
    refreshKey,
  );
  const { entries: i9Entries } = useRunScreenshots("i9-lookup", i9ItemId, refreshKey);

  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const entries = useMemo(
    () => [...personEntries, ...i9Entries].sort((a, b) => a.ts - b.ts),
    [personEntries, i9Entries],
  );

  const flat = useMemo<LightboxItem[]>(() => {
    const out: LightboxItem[] = [];
    for (const entry of entries) {
      for (let i = 0; i < entry.files.length; i++) out.push({ entry, fileIdx: i });
    }
    return out;
  }, [entries]);

  if (entries.length === 0) return null;

  const openFlat = (entry: ScreenshotEntry, fileIdx: number) => {
    const idx = flat.findIndex((item) => item.entry === entry && item.fileIdx === fileIdx);
    if (idx >= 0) setLightboxIdx(idx);
  };

  return (
    <div>
      <div className="space-y-2" aria-label="Lookup screenshots by source system">
        {entries.map((entry) => (
          <ScreenshotCard
            key={`${entry.ts}-${entry.label}`}
            entry={entry}
            onOpen={openFlat}
          />
        ))}
      </div>

      {lightboxIdx !== null && (
        <ScreenshotLightbox
          items={flat}
          idx={Math.min(lightboxIdx, flat.length - 1)}
          onNavigate={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </div>
  );
}

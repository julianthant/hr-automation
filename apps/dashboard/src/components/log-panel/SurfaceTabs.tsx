import { Database, Eye, Image as ImageIcon, ScrollText, SquarePen, type LucideIcon } from "lucide-react";

export type Surface = "logs" | "screenshots" | "preview" | "view-data" | "edit-data";

export const SURFACES: readonly { key: Surface; label: string; icon: LucideIcon }[] = [
  { key: "logs", label: "Logs", icon: ScrollText },
  { key: "screenshots", label: "Screenshots", icon: ImageIcon },
  { key: "preview", label: "Preview", icon: Eye },
  { key: "view-data", label: "View Data", icon: Database },
  { key: "edit-data", label: "Edit Data", icon: SquarePen },
];

export function SurfaceTabs({ id, surface, visible, select }: {
  id: string; surface: Surface; visible: typeof SURFACES; select: (value: Surface) => void;
}) {
  return <div role="tablist" aria-label="Log panel surface">
    {visible.map((s, index) => (
      <button key={s.key} type="button" role="tab" aria-label={s.label} id={id + s.key}
        aria-controls={id + "panel"} title={s.label} aria-selected={surface === s.key}
        tabIndex={surface === s.key ? 0 : -1} onClick={() => select(s.key)}
        onKeyDown={event => {
          const next = nextSurface(visible, index, event.key);
          if (!next) return;
          event.preventDefault();
          event.stopPropagation();
          select(next);
          document.getElementById(id + next)?.focus();
        }}>
        <s.icon aria-hidden />
      </button>
    ))}
  </div>;
}

export function nextSurface(visible: readonly { key: Surface }[], index: number, key: string) {
  if (key === "Home") return visible[0]?.key;
  if (key === "End") return visible.at(-1)?.key;
  if (key === "ArrowLeft") return visible.at(index - 1)?.key;
  if (key === "ArrowRight") return visible[(index + 1) % visible.length]?.key;
  return undefined;
}

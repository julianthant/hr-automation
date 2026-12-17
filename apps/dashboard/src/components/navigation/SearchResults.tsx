import { CircleAlert, CircleCheck, Clock, LoaderCircle, type LucideIcon } from "lucide-react";
import type { SearchResultRow } from "@/components/shared/types";

export interface SearchOption {
  key: string;
  label: string;
  icon: LucideIcon;
  tone?: string;
  tag?: string;
  choose: () => void;
}

export function runOption(row: SearchResultRow, workflow: string, onSelect: (row: SearchResultRow) => void): SearchOption {
  const [icon, tone] = ({
    failed: [CircleAlert, "danger"], running: [LoaderCircle, "info"],
    pending: [Clock, "warning"], skipped: [Clock, "neutral"], done: [CircleCheck, "positive"],
  } as const)[row.status];
  return {
    key: JSON.stringify([row.workflow, row.date, row.id, row.runId]),
    label: row.summary || row.id, icon, tone,
    tag: [workflow, row.displayStatus, row.date].join(" · "),
    choose: () => onSelect(row),
  };
}

export function SearchResults({ sections, selected, onHighlight, onPick }: {
  sections: {label: string; rows: SearchOption[]}[];
  selected: string | undefined;
  onHighlight: (key: string) => void;
  onPick: (item: SearchOption) => void;
}) {
  let index = 0;
  return sections.map(({label, rows}) => rows.length > 0 && (
    <div key={label} role="group" aria-label={label}>
      <div aria-hidden className="search-palette-label">{label}</div>
      {rows.map(item => (
        <div id={"palette-option-" + index++} key={item.key} role="option"
          aria-selected={selected === item.key} data-selected={selected === item.key}
          className="search-palette-row" onPointerMove={() => onHighlight(item.key)}
          onMouseDown={event => event.preventDefault()} onClick={() => onPick(item)}>
          <item.icon aria-hidden data-tone={item.tone} />
          <span className="search-palette-row-label">{item.label}</span>
          {item.tag && <span className="search-palette-row-tag">{item.tag}</span>}
        </div>
      ))}
    </div>
  ));
}

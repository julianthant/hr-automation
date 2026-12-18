import * as Dialog from "@radix-ui/react-dialog";
import { useRef, useState } from "react";
import { FileText, LayoutDashboard, LoaderCircle, Play, Search, Settings, X } from "lucide-react";
import { useRead } from "../hooks/read-resource.js";
import { SearchResults, runOption, type SearchOption } from "./SearchResults";
import { useWorkflows, autoLabel } from "@/lib/workflows-context";
import type { SearchResultRow } from "@/components/shared/types";
import "../../relay/search.css";

export interface SearchBarProps {
  onSelect: (row: SearchResultRow) => void;
  onWorkflow: (workflow: string) => void;
  onSettings: () => void;
  onOverview: () => void;
  onStart?: () => void;
  recentRuns: () => SearchResultRow[];
}

const filters = ["All", "Actions", "Runs", "Workflows"] as const;
type Filter = typeof filters[number];

export async function searchRuns(term: string, signal: AbortSignal) {
  const response = await fetch("/api/search?q=" + encodeURIComponent(term) + "&limit=10", { signal });
  if (!response.ok) throw new Error("Run history unavailable");
  const rows = await response.json() as SearchResultRow[];
  if (!Array.isArray(rows)) throw new Error("Invalid run history");
  return rows;
}

function highlightNext(options: SearchOption[], index: number, up: boolean, highlight: (key: string) => void) {
  const next = (index + (up ? -1 : 1) + options.length) % options.length;
  const option = options[next];
  if (!option) return;
  highlight(option.key);
  document.getElementById("palette-option-" + next)?.scrollIntoView({block: "nearest"});
}

export function SearchBar({ onSelect, onWorkflow, onSettings, onOverview, onStart, recentRuns, close }:
  SearchBarProps & { close: () => void }) {
  const registered = useWorkflows();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [highlight, setHighlight] = useState("");
  const [recent] = useState(recentRuns);
  const term = query.trim();
  const includeRuns = filter === "All" || filter === "Runs";
  const { data, loading, error: failed } = useRead(includeRuns && term ? term : null, searchRuns, 250);

  const matches = (text: string) => term.toLowerCase().split(/\s+/).every(word => text.toLowerCase().includes(word));
  const actions: SearchOption[] = [
    ...(onStart ? [{key: "start", label: "Start a run", icon: Play, choose: onStart}] : []),
    {key: "overview", label: "Dashboard", icon: LayoutDashboard, choose: onOverview},
    {key: "settings", label: "Settings", icon: Settings, choose: onSettings},
  ];
  const runs = term ? (data ?? []) : recent;
  const workflows = registered.filter(w => matches(w.label + " " + w.name));
  const sections = [
    {label: "Quick actions", rows: filter === "All" || filter === "Actions" ? actions.filter(a => matches(a.label)) : []},
    {label: "Runs", rows: includeRuns ? runs.slice(0, filter === "All" ? 5 : 10).map(row =>
      runOption(row, registered.find(w => w.name === row.workflow)?.label ?? autoLabel(row.workflow), onSelect)) : []},
    {label: "Workflows", rows: filter === "All" || filter === "Workflows" ?
      workflows.slice(0, filter === "All" ? 3 : workflows.length).map(w => ({
        key: "workflow:" + w.name, label: w.label || autoLabel(w.name), icon: FileText, choose: () => onWorkflow(w.name),
      })) : []},
  ];
  const options = sections.flatMap(section => section.rows);
  const index = Math.max(0, options.findIndex(option => option.key === highlight));
  const active = options[index];
  const reset = () => { setHighlight(""); list.current?.scrollTo(0, 0); input.current?.focus(); };
  const pick = (item: SearchOption) => { close(); item.choose(); };

  return <Dialog.Portal>
    <Dialog.Overlay className="search-palette-scrim" />
    <Dialog.Content className="search-palette" aria-describedby={undefined}
      onOpenAutoFocus={e => { e.preventDefault(); input.current?.focus(); }}
      onEscapeKeyDown={e => { if (input.current?.value) { e.preventDefault(); setQuery(""); reset(); } }}>
      <Dialog.Title className="sr-only">Search HR Automation</Dialog.Title>
      <div className="search-palette-field">
        <div className="relay-search-input">
          <Search aria-hidden />
          <input ref={input} role="combobox" aria-label="Search HR Automation" placeholder="Search HR Automation"
            autoComplete="off" aria-expanded aria-controls="palette-list" aria-autocomplete="list"
            aria-activedescendant={active ? "palette-option-" + index : undefined}
            value={query} onChange={e => { setQuery(e.target.value); reset(); }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || !active) return;
              if (e.key === "Enter") { e.preventDefault(); pick(active); }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                highlightNext(options, index, e.key === "ArrowUp", setHighlight);
              }
            }} />
          {loading && <LoaderCircle aria-label="Searching" className="motion-safe:animate-spin" />}
          {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); reset(); }}><X aria-hidden /></button>}
        </div>
      </div>
      <div ref={list} className="search-palette-list" id="palette-list" role="listbox" aria-label="Results">
        <SearchResults sections={sections} selected={active?.key} onHighlight={setHighlight} onPick={pick} />
        {!active && !failed && <p role="status" className="search-palette-empty">{loading ? "Searching runs…" : "No matches"}</p>}
      </div>
      <div className="search-palette-chips" role="group" aria-label="Filter results">
        {filters.map(name => <button key={name} type="button" aria-pressed={name === filter}
          onClick={() => { setFilter(name); reset(); }}>{name}</button>)}
      </div>
      {failed && <p role="alert" className="search-palette-notice">Run history is unavailable. Try again before starting another run.</p>}
    </Dialog.Content>
  </Dialog.Portal>;
}

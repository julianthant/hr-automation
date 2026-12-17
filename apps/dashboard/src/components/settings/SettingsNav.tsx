import { useRef, useState, type KeyboardEvent } from "react";
import {
  CircleUserRound, Keyboard, Search, SlidersHorizontal, X,
} from "lucide-react";
import { DialogClose, DialogTitle } from "@/components/ui/dialog";
import { FIELDS } from "./settings-forms.js";

export type SectionId = keyof typeof FIELDS | "keyboard";

interface Section {
  id: SectionId;
  label: string;
  icon: typeof SlidersHorizontal;
  group: string;
  keywords: string[];
}

const SECTIONS: Section[] = [
  { id: "general", label: "General", icon: SlidersHorizontal, group: "Personal",
    keywords: ["identity", "fiscal", "notifications", "desktop", "alerts", "failure", "review", "ocr"] },
  { id: "account", label: "Account", icon: CircleUserRound, group: "Personal",
    keywords: ["ucpath", "username", "password", "autofill", "duo", "setup", "sign in", "mfa", "security"] },
  { id: "keyboard", label: "Keyboard", icon: Keyboard, group: "Help", keywords: ["shortcuts", "hotkey", "navigation", "retry", "cancel", "search"] },
];

const GROUPS = Object.entries(Object.groupBy(SECTIONS, section => section.group));

interface Result {
  section: Section;
  label: string;
  context: string;
  target?: string;
  terms: string;
}

// As in Relay, only static labels and descriptions enter the search index.
const SEARCH_INDEX: Result[] = SECTIONS.flatMap((section): Result[] => {
  const { label, group, keywords, id } = section;
  const results: Result[] = [
    { section, label, context: group, terms: [label, group, ...keywords].join(" ").toLocaleLowerCase() },
  ];
  if (id !== "keyboard") {
    for (const field of Object.values(FIELDS[id])) {
      results.push({
        section, label: field.label, context: label, target: field.id,
        terms: [field.label, label].join(" ").toLocaleLowerCase(),
      });
    }
  }
  return results;
});

function searchSettings(query: string) {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return [];
  const words = term.split(/\s+/u);
  const rank = (result: Result) => {
    const label = result.label.toLocaleLowerCase();
    return label === term ? 0 : label.startsWith(term) ? 1 : 2;
  };
  return SEARCH_INDEX.filter(result => words.every(word => result.terms.includes(word)))
    .sort((a, b) => rank(a) - rank(b));
}

interface SettingsNavProps {
  activeId: SectionId;
  target?: string;
  openSection: (id: SectionId, target?: string) => void;
  isDirty: (id: SectionId) => boolean;
}

export function SettingsNav({ activeId, target, openSection, isDirty }: SettingsNavProps) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const resultsList = useRef<HTMLDivElement>(null);
  const results = searchSettings(query);

  function moveResultFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const links = [...event.currentTarget.querySelectorAll("button")];
    const index = links.findIndex(link => link === document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    if (event.key === "ArrowUp" && index === 0) search.current?.focus();
    else links[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
  }

  return (
    <nav aria-label="Settings sections" className="settings-panel-nav">
      <header className="settings-nav-header">
        <DialogTitle>Settings</DialogTitle>
        <DialogClose aria-label="Close settings" className="settings-icon-button">
          <X aria-hidden size={16} />
        </DialogClose>
      </header>
      <div className="settings-nav-search">
        <Search aria-hidden size={14} />
        <input
          aria-label="Search settings"
          placeholder="Search"
          value={query}
          ref={search}
          aria-controls={query.trim() ? "settings-search-results" : undefined}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !results[0]) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              resultsList.current?.querySelector("button")?.focus();
            }
            if (event.key === "Enter") {
              event.preventDefault();
              openSection(results[0].section.id, results[0].target);
            }
          }}
        />
        {query && (
          <button type="button" className="settings-icon-button" aria-label="Clear search"
            onClick={() => { setQuery(""); search.current?.focus(); }}>
            <X aria-hidden size={14} />
          </button>
        )}
      </div>
      {query.trim() ? (
        <div id="settings-search-results" ref={resultsList} className="settings-search-results" onKeyDown={moveResultFocus}>
          <span role="status" className={results.length ? "sr-only" : "px-3 text-xs text-muted-foreground"}>
            {results.length ? `${results.length} settings found` : "No settings found"}
          </span>
          {results.map(result => (
            <button type="button" key={result.target ?? result.section.id}
              aria-current={activeId === result.section.id && target === result.target ? "location" : undefined}
              className="settings-search-result" onClick={() => openSection(result.section.id, result.target)}>
              <result.section.icon aria-hidden />
              <span>{result.label}<small>{result.context}</small></span>
            </button>
          ))}
        </div>
      ) : (
        GROUPS.map(([group, sections]) => (
          <div key={group} className="settings-nav-group">
            <span>{group}</span>
            {sections?.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-current={activeId === id ? "page" : undefined}
                onClick={() => openSection(id)}>
                <Icon aria-hidden />
                {label}
                {isDirty(id) && (
                  <span className="ml-auto size-1.5 shrink-0 rounded-full bg-warning">
                    <span className="sr-only">Unsaved changes</span>
                  </span>
                )}
              </button>
            ))}
          </div>
        ))
      )}
    </nav>
  );
}

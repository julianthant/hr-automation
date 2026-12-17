import * as Dialog from "@radix-ui/react-dialog";
import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, PanelLeft, Search } from "lucide-react";
import { dateLocal } from "@/lib/utils";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { SearchBar, type SearchBarProps } from "./SearchBar";
import { NotificationBell } from "./NotificationBell";
import { FinishSetup } from "../settings/WorkspaceField";
import { SharePointDownloadButton } from "@/components/run-modal/SharePointDownloadButton";
import type { NotificationEntityRef } from "@/lib/notifications";

export function DayPicker({date, onDateChange}: {date: string; onDateChange: (day: string) => void}) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const day = new Date(date + "T00:00:00");
  const label = day.toLocaleDateString("en-US", {month:"short",day:"numeric",year:"numeric"});
  function move(by: number) {
    const next = new Date(day);
    next.setDate(next.getDate()+by);
    onDateChange(dateLocal(next));
  }
  return <div className="relay-day">
    <button type="button" aria-label="Previous day" onClick={() => move(-1)}><ChevronLeft aria-hidden /></button>
    <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
      <PopoverTrigger asChild><button type="button" aria-label={"Calendar, currently "+label}>{label}</button></PopoverTrigger>
      <PopoverContent align="center" className="p-4"><Calendar selected={date} onSelect={value => { onDateChange(value); setCalendarOpen(false); }}/></PopoverContent>
    </Popover>
    <button type="button" aria-label="Next day" onClick={() => move(1)}><ChevronRight aria-hidden /></button>
  </div>;
}

interface WorkspaceRailProps {
  date: string;
  children: (collapsed: boolean) => ReactNode;
  tools: ReactNode;
  sessionRef: (el: HTMLSpanElement | null) => void;
  palette: SearchBarProps;
  onOpenNotification: (ref: NotificationEntityRef) => void;
  failureCounts: Record<string, number>;
}

// Relay's workspace header and footer flank the independently scrolling workflow list.
export function WorkspaceRail({date, tools, sessionRef, children, palette, onOpenNotification, failureCounts}: WorkspaceRailProps) {
  const [collapsed,setCollapsed] = useState(() => localStorage.getItem("hr-rail-collapsed")==="true");
  const [search,setSearch] = useState(false);
  return <aside aria-label="Workspace" className="workspace-rail ui-theme-scope" data-collapsed={collapsed || undefined}>
    <header className="workspace-rail-header">
      <h2><svg width="24" height="24" viewBox="0 0 24 24" className="text-ui-info" aria-hidden>
        <g transform="rotate(-30 12 12)" stroke="currentColor" strokeWidth="5" strokeLinecap="round">
          <path d="M3.25 15H13.75" strokeOpacity=".5"/><path d="M10.25 9H20.75"/>
        </g>
      </svg>RRSS HR</h2>
      <div className="workspace-rail-actions">
        <button type="button" aria-label={collapsed ? "Expand sidebar":"Collapse sidebar"} title={collapsed ? "Expand sidebar":"Collapse sidebar"} aria-expanded={!collapsed}
          onClick={()=>{setCollapsed(!collapsed);localStorage.setItem("hr-rail-collapsed",String(!collapsed));}}><PanelLeft aria-hidden /></button>
        <NotificationBell failureCounts={failureCounts} date={date} onOpen={onOpenNotification} />
        <Dialog.Root open={search} onOpenChange={setSearch}>
          <Dialog.Trigger asChild>
            <button id="history-search" type="button" title="Search (/)" aria-label="Search history"><Search aria-hidden /></button>
          </Dialog.Trigger>
          {search && <SearchBar {...palette} close={() => setSearch(false)} />}
        </Dialog.Root>
      </div>
    </header>
    <div className="workspace-rail-body">{children(collapsed)}</div>
    <footer className="workspace-rail-footer">
      <FinishSetup collapsed={collapsed} />
      <div className="workspace-rail-icons">
        <span className="workspace-rail-icon-group">{tools}<SharePointDownloadButton /></span>
        <span className="workspace-rail-icon-group" ref={sessionRef}/>
      </div>
    </footer>
  </aside>;
}

import { Check, Play, Search, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isDashboardInputRunWorkflow, isDashboardUploadRunWorkflow } from "@hr-automation/domain/dashboard-run-surfaces";
import { cn } from "@/lib/utils";
import { autoLabel, useWorkflows } from "@/lib/workflows-context";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function canLaunch(name: string) {
  return isDashboardInputRunWorkflow(name) || isDashboardUploadRunWorkflow(name);
}

export function Toggle({ label, hint, value, change }: {
  label: string; hint?: string; value: boolean; change?: (value: boolean) => void;
}) {
  return <div className="flex items-center justify-between gap-4 px-4 py-3">
    <div>{label}{hint && <p className="text-muted-foreground text-xs mt-0.5">{hint}</p>}</div>
    <button type="button" role="switch" aria-checked={value} aria-label={label} disabled={!change}
      className={cn("shrink-0 w-8 h-[18px] rounded-full p-0.5 cursor-pointer disabled:opacity-50 disabled:cursor-default",
        value ? "bg-info" : "bg-muted-foreground/50")}
      onClick={() => change?.(!value)}>
      <span className={cn("block w-3.5 h-3.5 rounded-full bg-card", value && "translate-x-3.5")} />
    </button>
  </div>;
}

export function RunList({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return <section aria-label={title} className="space-y-3">
    <div className="flex items-baseline justify-between"><h3 className="font-medium text-sm">{title}</h3>{aside}</div>
    <div className="rounded-xl border border-border divide-y divide-border overflow-hidden">{children}</div>
  </section>;
}

function Picker({ value, pick }: { value: string; pick: (name: string) => void }) {
  const selected = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { selected.current?.scrollIntoView({ block: "nearest" }); }, [value]);
  const [query, setQuery] = useState("");
  const workflows = useWorkflows().filter(w => canLaunch(w.name) &&
    w.label.toLowerCase().includes(query.toLowerCase().trim()));
  const groups = Map.groupBy(workflows, w => w.category ?? "Other");
  return <nav aria-label="Workflow" className="flex flex-col w-48 max-sm:w-32 shrink-0 border-r border-border bg-muted/30">
    <label className="flex items-center gap-2 m-3 px-2 h-8 rounded-lg bg-card border border-border shrink-0">
      <Search aria-hidden className="size-3.5 text-muted-foreground" />
      <input type="search" aria-label="Search workflows" placeholder="Search" className="min-w-0 w-full"
        value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    <div className="overflow-y-auto px-2 pb-4 space-y-4">
      {Array.from(groups, ([name, members]) => <section key={name}>
        <h3 className="px-2 text-xs font-medium text-muted-foreground mb-1">{name}</h3>
        {members.map(w => <button type="button" key={w.name} ref={w.name === value ? selected : undefined} aria-current={w.name === value ? "page" : undefined}
          onClick={() => pick(w.name)}
          className={cn("flex items-center gap-2 px-2 w-full min-h-8 rounded-lg text-left cursor-pointer hover:bg-muted",
            w.name === value && "bg-info/10 text-info font-medium")}>
          <span className="w-3.5 shrink-0">{w.name === value && <Check aria-hidden className="size-3.5" />}</span>
          {w.label}
        </button>)}
      </section>)}
      {!workflows.length && <p role="status" className="px-2 text-muted-foreground">No workflows found</p>}
    </div>
  </nav>;
}

export interface LaunchLayoutProps {
  workflow: string;
  sourceLabel?: string;
  pick: (name: string) => void;
  close: () => void;
  onStarted: () => void;
  returnFocus: HTMLElement | null;
}

export function LaunchLayout({ layout, stages, index, go, busy, disabled, children, hint, submit, label }: {
  layout: LaunchLayoutProps; stages: string[]; index: number; go: (i: number) => void;
  busy: boolean; disabled: boolean; children: ReactNode; hint: ReactNode; submit: () => void; label: string;
}) {
  const { workflow, sourceLabel, pick, close, returnFocus } = layout;
  const name = useWorkflows().find(w => w.name === workflow)?.label ?? autoLabel(workflow);
  const last = index === stages.length - 1;
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent hideClose size="xl" className="flex flex-col h-[min(40rem,94dvh)] max-w-[min(55rem,96vw)] overflow-hidden rounded-xl text-[13px]"
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (!document.querySelector('[role="dialog"][data-state="open"]')) returnFocus?.focus({ preventScroll: true });
      }}>
      <DialogHeader className="shrink-0 gap-0 py-3">
        <DialogTitle>{sourceLabel ? "Rerun" : "Start run"}</DialogTitle>
        <DialogDescription>{name}{sourceLabel && ` · ${sourceLabel}`}</DialogDescription>
        <button type="button" aria-label="Close" disabled={busy} onClick={close}
          className="absolute right-4 top-4 p-1.5 rounded-lg hover:bg-muted cursor-pointer"><X aria-hidden className="size-4" /></button>
      </DialogHeader>
      <fieldset disabled={busy} className="flex flex-1 min-h-0 min-w-0">
        {!sourceLabel && <Picker value={workflow} pick={pick} />}
        <div className="flex flex-1 flex-col min-w-0 min-h-0">
          <ol aria-label="Run configuration path" className="shrink-0 flex flex-wrap items-center gap-1 border-b border-border min-h-12 px-3">
            {stages.map((stage, i) => <li key={stage} aria-current={i === index ? "step" : undefined}>
              <button type="button" aria-label={`${i + 1} ${stage}`} disabled={i > index} onClick={() => go(i)}
                className={cn("flex items-center gap-2 px-2 h-8 rounded-lg enabled:cursor-pointer enabled:hover:bg-muted",
                  i === index ? "font-medium" : "text-muted-foreground")}>
                <span aria-hidden className={cn("grid size-5 place-items-center rounded-full text-xs border border-border",
                  i === index && "bg-info text-info-foreground border-transparent")}>
                  {i < index ? <Check className="size-3.5 text-success" /> : i + 1}
                </span>{stage}
              </button>
            </li>)}
          </ol>
          <div key={index} className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">{children}</div>
        </div>
      </fieldset>
      <DialogFooter className="shrink-0 flex-wrap bg-card justify-between">
        <div className="min-w-0 wrap-anywhere text-xs text-muted-foreground" aria-live="polite">{hint}</div>
        <button type="button" disabled={busy || disabled} onClick={last ? submit : () => go(index + 1)}
          className="flex shrink-0 items-center gap-2 px-4 h-8 font-medium rounded-lg bg-info text-info-foreground cursor-pointer hover:bg-info/90 disabled:opacity-50 disabled:cursor-default">
          {last && <Play aria-hidden className="size-3.5" />}{busy ? "Starting…" : last ? label : "Continue"}
        </button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

import { createPortal } from "react-dom";
import { useLayoutEffect, useRef, useState } from "react";
import { Terminal as TerminalIcon, AlertTriangle, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { WorkflowInstanceState } from "@/components/shared/types";
import { useClock } from "@/components/hooks/useClock";
import { useSessions } from "@/components/hooks/useSessions";
import { useTerminalDrawer } from "@/components/hooks/useTerminalDrawer";
import { AddWorkerButton } from "./AddWorkerButton";
import { LiveIndicator } from "./LiveIndicator";
import { WorkflowBox } from "./WorkflowBox";

const BAR_HEIGHT = 36;
const MAX_DRAWER_HEIGHT = 320;
const MIN_BODY_HEIGHT = 32;

export function bucketDaemonCounts(workers: WorkflowInstanceState[]): {
  running: number;
  authenticating: number;
  idle: number;
  failed: number;
} {
  let running = 0;
  let authenticating = 0;
  let idle = 0;
  let failed = 0;
  for (const w of workers) {
    if (w.crashedOnLaunch || w.finalStatus === "failed") {
      failed += 1;
    } else if (w.itemInFlight) {
      running += 1;
    } else if (w.daemonPhase === "idle" || w.daemonPhase === "keepalive") {
      idle += 1;
    } else {
      authenticating += 1;
    }
  }
  return { running, authenticating, idle, failed };
}

export function bucketBrowserHealth(workers: WorkflowInstanceState[]): {
  total: number;
  failed: number;
  degraded: number;
  refreshing: number;
  healthy: number;
} {
  let total = 0;
  let failed = 0;
  let degraded = 0;
  let refreshing = 0;
  let healthy = 0;
  for (const w of workers) {
    for (const s of w.sessions) {
      for (const b of s.browsers) {
        total += 1;
        if (b.health === "failed") failed += 1;
        else if (b.health === "unhealthy") degraded += 1;
        else if (b.health === "refreshing") refreshing += 1;
        else healthy += 1;
      }
    }
  }
  return { total, failed, degraded, refreshing, healthy };
}

function isDifferentPeer(w: WorkflowInstanceState, self: WorkflowInstanceState): boolean {
  if (w.pid != null && self.pid != null) return w.pid !== self.pid;
  return w.instance !== self.instance;
}

function hasReassignablePeer(
  instances: WorkflowInstanceState[],
  self: WorkflowInstanceState,
): boolean {
  if (!self.workflow) return false;
  return instances.some(
    (w) =>
      isDifferentPeer(w, self) &&
      w.workflow === self.workflow &&
      w.pidAlive &&
      w.active &&
      !w.crashedOnLaunch,
  );
}

interface TerminalDrawerProps {
  sessionSlot?: HTMLSpanElement | null;
  connected: boolean;
  viewingHistory?: boolean;
  queuedCounts: Record<string, number>;
}

function DrawerClock() {
  return <>{useClock()}</>;
}

export function TerminalDrawer({ sessionSlot, connected, viewingHistory = false, queuedCounts }: TerminalDrawerProps) {
  const { open, shortcutRef, toggle } = useTerminalDrawer();
  const { state } = useSessions();

  const visible = state.workflows.filter((w) => w.pidAlive || w.crashedOnLaunch);
  const active = visible.filter((w) => w.active || w.crashedOnLaunch);
  const count = active.length;

  const { running, authenticating, idle, failed } = bucketDaemonCounts(active);
  const browserHealth = bucketBrowserHealth(active);

  const workerCounts: Record<string, number> = {};
  for (const w of active) {
    if (w.workflow && !w.crashedOnLaunch) {
      workerCounts[w.workflow] = (workerCounts[w.workflow] ?? 0) + 1;
    }
  }

  const contentRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState(0);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () => setContentHeight(el.scrollHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const bodyHeight = Math.max(contentHeight, MIN_BODY_HEIGHT);
  const openHeight = Math.min(BAR_HEIGHT + bodyHeight, MAX_DRAWER_HEIGHT);

  return (
    <>
    {sessionSlot && createPortal(<>
      <button type="button" className="relative" aria-label="Sessions console" title="Sessions console (Ctrl+J)" aria-expanded={open} aria-controls="terminal-drawer" onClick={toggle}>
        <TerminalIcon aria-hidden />
        {count>0 && <span className="absolute top-0 right-0 size-1.5 rounded-full bg-info"/>}
      </button>
      <AddWorkerButton workerCounts={workerCounts} queuedCounts={queuedCounts} />
    </>,sessionSlot)}
    <div ref={shortcutRef}
      aria-hidden={!open}
      inert={!open}
      id="terminal-drawer"
      role="region"
      aria-label="Active sessions drawer"
      className={cn(
        "terminal-drawer",
        "shrink-0 bg-background overflow-hidden flex flex-col",
      )}
      style={{
        height: open ? `${openHeight}px` : "0px",
        transition: "height 180ms cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    >
      <div
        className={cn(
          "h-9 w-full flex items-center justify-between pl-4 pr-6 shrink-0",
          "border-accent-foreground/40",
          open ? "border-b" : "border-t",
          "hover:bg-foreground/5 transition-colors",
        )}
      >
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls="terminal-drawer-body"
          className={cn(
            "flex items-center gap-3 min-w-0 flex-1 h-full rounded-sm",
            "text-[12px] text-muted-foreground",
            "outline-none focus-visible:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring",
            "select-none cursor-pointer",
          )}
        >
          <TerminalIcon className="w-3.5 h-3.5 text-muted-foreground shrink-0" strokeWidth={2} />
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">session</span>
          <SessionSummary count={count} running={running} authenticating={authenticating} idle={idle} failed={failed} />
          <BrowserHealthSummary failed={browserHealth.failed} degraded={browserHealth.degraded} refreshing={browserHealth.refreshing} />
        </button>
        <span className="flex items-center gap-3 shrink-0 pl-3">
          {!sessionSlot && <AddWorkerButton workerCounts={workerCounts} queuedCounts={queuedCounts} />}
          <LiveIndicator connected={connected} viewingHistory={viewingHistory} />
          <span className="font-mono text-[12px] text-muted-foreground font-medium tabular-nums leading-none">
            {open && <DrawerClock />}
          </span>
        </span>
      </div>

      <div
        id="terminal-drawer-body"
        className={cn(
          "flex-1 min-h-0",
          "transition-opacity duration-[120ms] delay-[60ms] ease-out",
          open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none",
        )}
      >
        <div ref={contentRef} className="min-w-0 flex">
          {!open ? null : active.length === 0 ? (
            <div className="flex min-w-0 flex-1 items-center px-4 py-3 font-mono text-[11px] text-muted-foreground">
              No active workflows
            </div>
          ) : (
            <div
              className={cn(
                "min-w-0 flex-1 flex gap-2.5 px-3.5 pt-3 pb-5",
                "overflow-x-auto overflow-y-hidden items-stretch",
                "[scrollbar-width:thin]",
              )}
            >
              {active.map((wf) => (
                <WorkflowBox
                  key={wf.instance}
                  workflow={wf}
                  reassignable={hasReassignablePeer(active, wf)}
                  queued={wf.workflow ? queuedCounts[wf.workflow] ?? 0 : 0}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
    </>
  );
}

function CountBadge({ count, noun = "active" }: { count: number; noun?: string }) {
  const tone = count > 0 ? "active" : "zero";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-[2px] text-[11px] leading-none",
        tone === "active"
          ? "bg-primary/15 text-primary"
          : "bg-muted text-muted-foreground",
      )}
      aria-label={`${count} ${noun}`}
    >
      <span
        aria-hidden
        className={cn(
          "w-1.5 h-1.5 rounded-full bg-current",
          tone === "active" ? "motion-safe:animate-pulse" : "opacity-40",
        )}
      />
      <span className="font-mono tabular-nums">{count} {noun}</span>
    </span>
  );
}

function SessionSummary({
  count,
  running,
  authenticating,
  idle,
  failed,
}: {
  count: number;
  running: number;
  authenticating: number;
  idle: number;
  failed: number;
}) {
  if (count === 0) return <CountBadge count={0} />;
  return (
    <span
      className="inline-flex items-center gap-2.5"
      aria-label={`${running} running, ${authenticating} authenticating, ${idle} idle, ${failed} failed`}
    >
      {failed > 0 && <DotGroup tone="failed" n={failed} label="failed" />}
      {running > 0 && <DotGroup tone="running" n={running} label="running" />}
      {authenticating > 0 && <DotGroup tone="authenticating" n={authenticating} label="authenticating" />}
      {idle > 0 && <DotGroup tone="idle" n={idle} label="idle" />}
    </span>
  );
}

function BrowserHealthSummary({
  failed,
  degraded,
  refreshing,
}: {
  failed: number;
  degraded: number;
  refreshing: number;
}) {
  if (failed === 0 && degraded === 0 && refreshing === 0) return null;
  return (
    <span
      className="inline-flex items-center gap-2 pl-2.5 ml-0.5 border-l border-border/60"
      aria-label={`${failed} failed, ${degraded} degraded, ${refreshing} refreshing browsers`}
    >
      {failed > 0 && (
        <span className="inline-flex items-center gap-1 text-[11px] text-destructive leading-none" title={`${failed} browser(s) failed`}>
          <AlertTriangle aria-hidden className="w-3 h-3" />
          <span className="font-mono tabular-nums">{failed}</span>
        </span>
      )}
      {degraded > 0 && (
        <span className="inline-flex items-center gap-1 text-[11px] text-warning leading-none" title={`${degraded} browser(s) degraded`}>
          <AlertTriangle aria-hidden className="w-3 h-3" />
          <span className="font-mono tabular-nums">{degraded}</span>
        </span>
      )}
      {refreshing > 0 && (
        <span className="inline-flex items-center gap-1 text-[11px] text-info leading-none" title={`${refreshing} browser(s) recovering`}>
          <Loader2 aria-hidden className="w-3 h-3 animate-spin motion-reduce:animate-none" />
          <span className="font-mono tabular-nums">{refreshing}</span>
        </span>
      )}
    </span>
  );
}

function DotGroup({
  tone,
  n,
  label,
}: {
  tone: "running" | "authenticating" | "idle" | "failed";
  n: number;
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground leading-none">
      <span
        aria-hidden
        className={cn(
          "w-1.5 h-1.5 rounded-full",
          tone === "failed" && "bg-destructive",
          tone === "running" && "bg-info motion-safe:animate-pulse",
          tone === "authenticating" && "bg-warning motion-safe:animate-pulse",
          tone === "idle" && "bg-muted-foreground",
        )}
      />
      <span className="font-mono tabular-nums">{n}</span>
      <span>{label}</span>
    </span>
  );
}

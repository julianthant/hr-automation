import { DayPicker } from "../navigation/TopBar";
import type { QueueState } from "../hooks/useEntries.js";
import { LayoutGrid } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkflows, autoLabel } from "@/lib/workflows-context";

interface OverviewPanelProps {
  state: QueueState;
  countsAvailable: boolean;
  workflows: string[];
  wfCounts: Record<string, number>;
  failureCounts: Record<string, number>;
  date: string;
  onDateChange?: (date: string) => void;
  onPick: (workflow: string) => void;
}

function StatCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: "default" | "failed" | "ok" | "review";
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-1 font-mono text-2xl font-bold tabular-nums",
          tone === "failed" && "text-destructive",
          tone === "ok" && "text-success",
          tone === "review" && "text-warning",
        )}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function summarizeOverview({ workflows, wfCounts, failureCounts, countsAvailable }: Pick<OverviewPanelProps,
  "workflows" | "wfCounts" | "failureCounts" | "countsAvailable">) {
  const known = new Set(workflows);
  if (!countsAvailable || known.size !== workflows.length ||
    Object.keys({ ...wfCounts, ...failureCounts }).some(key => !known.has(key))) return null;
  const rows = [];
  let totalRuns = 0;
  let totalFailed = 0;
  for (const wf of workflows) {
    const total = wfCounts[wf];
    if (total === undefined) return null;
    const failed = failureCounts[wf] ?? 0;
    if (total || failed) rows.push({ wf, total, failed });
    totalRuns += total;
    totalFailed += failed;
  }
  rows.sort((a, b) => b.total - a.total || b.failed - a.failed);
  const okRate = totalRuns && rows.every(row => row.failed <= row.total)
    ? 100 * (totalRuns - totalFailed) / totalRuns : null;
  return { rows, totalRuns, totalFailed, okRate };
}

function overviewMessage(state: QueueState, available: boolean) {
  if (state === "pending") return "Loading overview…";
  if (state === "unavailable") return "Overview unavailable. Waiting for a connection.";
  if (state === "retained") return available
    ? "Disconnected. Showing the last available counts." : "Disconnected. Workflow counts unavailable.";
  return available ? null : "Workflow counts unavailable.";
}

export function OverviewPanel({
  state, countsAvailable,
  workflows,
  wfCounts,
  failureCounts,
  date,
  onDateChange,
  onPick,
}: OverviewPanelProps) {
  const registered = useWorkflows();
  const labelFor = (wf: string): string =>
    registered.find((r) => r.name === wf)?.label ?? autoLabel(wf);

  const summary = summarizeOverview({ workflows, wfCounts, failureCounts, countsAvailable });
  const message = overviewMessage(state, Boolean(summary));

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-background p-6">
      <div className="mb-1 flex items-center gap-2">
        <LayoutGrid aria-hidden className="h-4 w-4 text-muted-foreground" />
        <h1 className="text-[15px] font-semibold">Overview</h1>
        <div className="ml-auto text-sm">{onDateChange ? <DayPicker date={date} onDateChange={onDateChange} /> : date}</div>
      </div>
      <p className="mb-5 text-[12.5px] text-muted-foreground">
        Every workflow at a glance for the selected day. Click a row to open its queue.
      </p>

      {message && <p role="status" className="mb-3 text-sm text-ui-secondary">{message}</p>}
      {summary && <OverviewCounts {...summary} live={state === "live"} date={date} labelFor={labelFor} onPick={onPick} />}
    </div>
  );
}

function OverviewCounts({ rows, totalRuns, totalFailed, okRate, date, live, labelFor, onPick }:
  NonNullable<ReturnType<typeof summarizeOverview>> & Pick<OverviewPanelProps, "date" | "onPick"> & {
    live: boolean; labelFor: (workflow: string) => string;
  }) {
  const activeWorkflows = rows.length;
  const rateLabel = !live || okRate === null ? "—" :
    okRate < 100 && okRate >= 99.5 ? ">99%" : `${Math.round(okRate)}%`;
  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Runs" value={totalRuns} sub={`across ${activeWorkflows} workflow${activeWorkflows === 1 ? "" : "s"}`} />
        <StatCard label="Failed" value={totalFailed} tone="failed" sub={totalFailed ? "needs attention" : undefined} />
        <StatCard label="Workflows active" value={activeWorkflows} />
        <StatCard label="Non-failed rate" value={rateLabel} tone={!live || okRate === null ? "default" : okRate >= 90 ? "ok" : "review"} />
      </div>

      {rows.length === 0 ? live && (
        <div className="rounded-xl border border-border bg-card p-10 text-center text-[13px] text-muted-foreground">
          No runs on {date}.
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-card/60">
                {["Workflow", "Runs", "Failed", "Health"].map((h) => (
                  <th
                    key={h}
                    className="border-b border-border px-4 py-2.5 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                return <OverviewRow key={r.wf} r={r} label={labelFor(r.wf)} live={live} onPick={onPick} />;
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function OverviewRow({ r, label, live, onPick }: Pick<OverviewPanelProps, "onPick"> & {
  r: { wf: string; total: number; failed: number }; label: string; live: boolean;
}) {
  const okPct = live && r.total && r.failed <= r.total ? 100 * (r.total - r.failed) / r.total : null;
  return (
    <tr
      role="button"
      tabIndex={0}
      onClick={() => onPick(r.wf)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick(r.wf);
        }
      }}
      className="cursor-pointer border-b border-border last:border-0 outline-none transition-colors hover:bg-secondary focus-visible:bg-secondary"
    >
      <td className="px-4 py-3 font-semibold text-foreground">{label}</td>
      <td className="px-4 py-3 font-mono tabular-nums">{r.total}</td>
      <td
        className={cn(
          "px-4 py-3 font-mono tabular-nums",
          r.failed > 0 ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {r.failed}
      </td>
      <td className="px-4 py-3">
        {okPct === null ? "—" : <span className="inline-flex h-1.5 w-[140px] overflow-hidden rounded-full bg-accent align-middle">
          <span
            className={cn("h-full", r.failed > 0 ? "bg-warning" : "bg-success")}
            style={{ width: `${okPct}%` }}
          />
        </span>}
      </td>
    </tr>
  );
}

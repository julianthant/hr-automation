import { useMemo } from "react";
import { Clock, ClipboardCheck, FileText, Folder, LayoutDashboard, Plus, Search, UserMinus, UserPlus, Wallet, Wrench, type LucideIcon } from "lucide-react";
import { getInputRunConfig } from "@hr-automation/contracts/input-run-registry";
import { isRunModalEnabled } from "@/lib/run-modal-registry";
import { useWorkflows, autoLabel, type WorkflowMetadata } from "@/lib/workflows-context";

interface WorkflowRailProps {
  collapsed?: boolean;
  onStart?: (wf:string) => void;
  workflow: string;
  /** Workflow names seen via SSE (file-on-disk discovery). */
  workflows: string[];
  entryCounts: Record<string, number>;
  /**
   * Per-workflow collapsed top-level QUEUED surface count (backend
   * `wfQueuedCounts`). This is the SAME collapse model as the total
   * (`entryCounts`), so the queued sub-badge is always `<= total` — unlike the
   * old raw `useQueueDepth` SQLite task count, which counted every delegated
   * member and could exceed the collapsed total (ISS-002: "53 queued / 18").
   */
  queuedCounts: Record<string, number>;
  onWorkflowChange: (wf: string) => void;
  /** When true, the Overview entry is highlighted (queue panels are hidden). */
  overviewActive?: boolean;
  /** Opens the cross-workflow Overview landing. Omit to hide the entry. */
  onShowOverview?: () => void;
}

interface Group {
  label: string;
  members: string[];
}

/**
 * Preferred display order for category groups in the rail. Categories not
 * listed here are appended in the order they're first seen. Members within
 * each group preserve their order of registration in `useWorkflows()`.
 *
 * Workflows that omit `category` in `defineWorkflow` fall into the trailing
 * "Other" group automatically, so a missing declaration never hides a
 * workflow — just downgrades its placement.
 */
const PREFERRED_CATEGORY_ORDER: readonly string[] = [
  "Onboarding",
  "OnBase",
  "Separations",
  "Work Study",
  "Payroll",
  "Timekeeping",
  "Search",
  "Utils",
];

const OTHER_GROUP = "Other";

const icons: Record<string, LucideIcon> = {
  Search, Onboarding: UserPlus, OnBase: FileText, Separations: UserMinus,
  "Work Study": ClipboardCheck, Payroll: Wallet, Timekeeping: Clock, Utils: Wrench,
};

export function WorkflowRail({
  workflow,
  workflows,
  entryCounts,
  queuedCounts,
  onWorkflowChange,
  collapsed = false, onStart,
  overviewActive = false,
  onShowOverview,
}: WorkflowRailProps) {
  const registered = useWorkflows();

  const labelFor = (wf: string): string =>
    registered.find((r) => r.name === wf)?.label ?? autoLabel(wf);

  const displayGroups = useMemo<Group[]>(() => {
    return computeDisplayGroups({ registered, seen: workflows });
  }, [registered, workflows]);

  return <nav aria-label="Workflows" className="workflow-rail" data-collapsed={collapsed || undefined}>
    <div className="workflow-rail-groups">
      {onShowOverview && <section className="workflow-rail-group">
        <button type="button" onClick={onShowOverview} aria-current={overviewActive ? "page":undefined}
          aria-label="Dashboard" title="Dashboard" className="rail-overview">
          <LayoutDashboard aria-hidden className="size-3.5"/>{!collapsed && "Dashboard"}
        </button>
      </section>}
      {displayGroups.map(group=>{
        const Icon=icons[group.label] ?? Folder;
        return <section key={group.label} className="workflow-rail-group">
          {!collapsed && <h3><Icon aria-hidden className="size-3.5 shrink-0"/>{group.label}</h3>}
          <ul>{group.members.map(wf=>{
            const label=labelFor(wf);
            const active=wf===workflow && !overviewActive;
            const count=entryCounts[wf] || 0;
            const queued=queuedCounts[wf] || 0;
            const canStart=!!(getInputRunConfig(wf) || isRunModalEnabled(wf));
            return <li key={wf} className="workflow-rail-item">
              <button type="button" aria-current={active?"page":undefined} aria-label={label} title={label}
                onClick={()=>onWorkflowChange(wf)}>
                {collapsed ? <span className="workflow-rail-initials">{label.split(/[ -]+/).map(part=>part[0]).join("").slice(0,2).toUpperCase()}</span> :
                 <span className="truncate">{label}</span>}
                {!collapsed && count>0 && <span className="rail-count">
                  {queued>0 && <span title={queued+" queued"} className="mr-1.5 text-ui-warning">{queued} queued</span>}<span title={count+" total"}>{count}</span>
                </span>}
              </button>
              {!collapsed && canStart && onStart && <button type="button" className="workflow-rail-start"
                aria-label={"Start run: "+label} title={"Start run: "+label} onClick={()=>onStart(wf)}><Plus aria-hidden className="size-3.5"/></button>}
            </li>;
          })}</ul>
        </section>;
      })}
    </div>
  </nav>;
}

/**
 * Build the rendered group list from the registry + the SSE-discovered set.
 * Pure helper, exported indirectly via tests if ever needed.
 *
 * - Each registered workflow's `category` (declared in `defineWorkflow`) bins
 *   it into a group; missing categories bin into "Other".
 * - SSE-discovered workflows that aren't in the registry yet (race during
 *   first paint) also bin into "Other" so they never disappear.
 * - Group order: every entry in `PREFERRED_CATEGORY_ORDER` (including those
 *   with zero members today, dropped at render), followed by any newly-seen
 *   categories in first-seen order, with "Other" always last.
 * - Member order within a group: registration order from `useWorkflows()`,
 *   then any SSE-only names appended at the end.
 */
function computeDisplayGroups(args: {
  registered: WorkflowMetadata[];
  seen: string[];
}): Group[] {
  const { registered, seen } = args;
  const byCategory = new Map<string, string[]>();
  const sawOrder: string[] = [];

  const ensure = (cat: string): string[] => {
    let arr = byCategory.get(cat);
    if (!arr) {
      arr = [];
      byCategory.set(cat, arr);
      sawOrder.push(cat);
    }
    return arr;
  };

  for (const r of registered) {
    const cat = r.category ?? OTHER_GROUP;
    ensure(cat).push(r.name);
  }

  const inRegistry = new Set(registered.map((r) => r.name));
  for (const name of seen) {
    if (inRegistry.has(name)) continue;
    ensure(OTHER_GROUP).push(name);
  }

  const orderedCats: string[] = [];
  for (const cat of PREFERRED_CATEGORY_ORDER) {
    if (byCategory.has(cat)) orderedCats.push(cat);
  }
  for (const cat of sawOrder) {
    if (cat === OTHER_GROUP) continue;
    if (PREFERRED_CATEGORY_ORDER.includes(cat)) continue;
    orderedCats.push(cat);
  }
  if (byCategory.has(OTHER_GROUP)) orderedCats.push(OTHER_GROUP);

  return orderedCats.map((label) => ({
    label,
    members: byCategory.get(label) ?? [],
  }));
}

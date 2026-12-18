import { resolveQueueSelection } from "./dashboard-selection.js";
import { dateLocal } from "./utils.js";
import { toast } from "./notify.js";
import type { groupMergedEntries } from "../components/shared/entry-display.js";
import type { TrackerEntry } from "../components/shared/types.js";

type Registry = readonly { name: string }[];
type Groups = ReturnType<typeof groupMergedEntries>;

export function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  return {
    workflow: params.get("wf") || "onboarding",
    selectedId: params.get("id"),
    date: params.get("date") || dateLocal(),
    parent: null as string | null,
  };
}

type Route = ReturnType<typeof readUrlState>;

function resolveWorkflow(registry: Registry, workflow: string) {
  const first = registry[0];
  if (!first || registry.some(item => item.name === workflow)) return workflow;
  const fallback = registry.find(item => item.name === "onboarding") ?? first;
  toast.warning(`Unknown workflow "${workflow}"`, {
    description: `URL ?wf= didn't match any registered workflow. Showing ${fallback.name}.`,
    duration: 6000,
  });
  return fallback.name;
}

function replace({ workflow, selectedId, date }: Route) {
  const params = new URLSearchParams({ wf: workflow });
  if (selectedId !== null) params.set("id", selectedId);
  params.set("date", date);
  if (new URLSearchParams(window.location.search).get("debug") === "1") params.set("debug", "1");
  window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
}

export function openDashboard(registry: Registry) {
  const route = readUrlState();
  replace({ ...route, workflow: resolveWorkflow(registry, route.workflow) });
  document.title = "HR Dashboard";
}

export function createNavigation(initial: Route, registry: Registry, publish: (route: Route) => void) {
  let current = initial;
  let groups: Groups = [];
  let entries: TrackerEntry[] = [];

  function navigate(patch: Partial<Route>) {
    const next = { ...current, ...patch };
    if (patch.workflow !== undefined) next.workflow = resolveWorkflow(registry, patch.workflow);
    const changed = next.workflow !== current.workflow || next.date !== current.date;
    if (changed) {
      groups = [];
      entries = [];
      document.title = "HR Dashboard";
    }
    if (next.selectedId) {
      const member = next.parent && entries.some(e => e.id === next.selectedId && e.parentRunId === next.parent);
      if (!member) next.selectedId = resolveQueueSelection(next.selectedId, groups, null);
    }
    if (!changed && next.selectedId === current.selectedId && next.parent === current.parent) return;
    current = next;
    replace(next);
    publish(next);
  }

  function receive(workflow: string, date: string, items: TrackerEntry[], merged: Groups) {
    if (workflow !== current.workflow || date !== current.date) return false;
    entries = items;
    groups = merged;
    navigate({});
    const running = groups.filter(g => g.primary.status === "running").length;
    const title = running ? `${running} running — HR Dashboard` : "HR Dashboard";
    if (document.title !== title) document.title = title;
    return true;
  }

  return { navigate, receive, selected: () => current.selectedId };
}

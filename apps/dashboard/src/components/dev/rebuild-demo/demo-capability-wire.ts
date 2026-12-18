import {
  DEMO_WORKFLOWS,
  type CapabilityAbsenceWire,
  type CapabilityKey,
  type DemoWorkflowId,
  type DemoWorkflowRef,
  type StartMethodKind,
} from "./demo-wire";
import { dryRunPosture, graphFor } from "./demo-explorer-wire";

export type { CapabilityAbsenceWire, CapabilityKey } from "./demo-wire";

export interface CapabilitySpec {
  key: CapabilityKey;
  label: string;
  meaning: string;
}

export const CAPABILITY_SPECS: CapabilitySpec[] = [
  {
    key: "startable",
    label: "Startable",
    meaning: "Whether you can start this yourself, and by which methods — typed values, an uploaded file, a spreadsheet, or a bare start with no subject.",
  },
  {
    key: "dryRun",
    label: "Dry run",
    meaning: "Offers a rehearsal that reads everything for real and writes nothing. A workflow that changes no system of record has nothing to rehearse.",
  },
  {
    key: "roster",
    label: "Roster",
    meaning: "Can resolve names to employee IDs off a roster file instead of a lookup per person.",
  },
  {
    key: "workers",
    label: "Workers",
    meaning: "Lets you choose how many browsers work the start in parallel. Every worker needs its own authenticated session.",
  },
  {
    key: "presets",
    label: "Presets",
    meaning: "Offers a run mode that SKIPS steps. A preset never changes what the remaining steps do.",
  },
  {
    key: "duplicateCheck",
    label: "Duplicate check",
    meaning: "Can refuse the start when this document has already been filed for this person, instead of filing it twice.",
  },
  {
    key: "multiFile",
    label: "Multi-file",
    meaning: "More than one file may be picked in a single start.",
  },
  {
    key: "merge",
    label: "Merge",
    meaning: "Several picked files become ONE document rather than several independent runs.",
  },
  {
    key: "subSelections",
    label: "Sub-selections",
    meaning: "The choices the start modal asks before it enqueues anything — form type, document type, run mode, roster, workers.",
  },
  {
    key: "memberOutcomes",
    label: "Member outcomes",
    meaning: "Its member rows answer with a fixed outcome vocabulary, so a fan-out of fifty can be read by outcome rather than by prose.",
  },
  {
    key: "delegation",
    label: "Delegates",
    meaning: "Hands part of its work to another workflow, which runs as its own row in its own panel.",
  },
  {
    key: "systemWrite",
    label: "Writes to a system of record",
    meaning: "Changes something in UCPath, Kuali, Kronos, OnBase or the I-9 portal. A downloaded file is an output, not a write — nothing about it needs undoing.",
  },
];

export type CapabilityState = "available" | CapabilityAbsenceWire["state"];

export interface CapabilityCell {
  key: CapabilityKey;
  state: CapabilityState;
  detail?: string;
  reason?: string;
}

export interface CapabilityRow {
  workflowId: DemoWorkflowId;
  label: string;
  cells: CapabilityCell[];
}

const METHOD_LABEL: Record<StartMethodKind, string> = {
  typed: "typed",
  upload: "upload",
  spreadsheet: "spreadsheet",
  bare: "bare",
};

const START_DERIVED: ReadonlySet<CapabilityKey> = new Set<CapabilityKey>([
  "startable",
  "dryRun",
  "roster",
  "workers",
  "presets",
  "duplicateCheck",
  "multiFile",
  "merge",
  "subSelections",
]);

function absence(ref: DemoWorkflowRef, key: CapabilityKey): CapabilityCell {
  if (!ref.start && START_DERIVED.has(key) && ref.notStartable) {
    return { key, state: "not-applicable", reason: ref.notStartable };
  }
  const served = ref.absences?.[key];
  if (served) return { key, state: served.state, reason: served.reason };
  return { key, state: "not-built", reason: "No reason served — the descriptor declares neither the capability nor why it is absent." };
}

function available(key: CapabilityKey, detail: string): CapabilityCell {
  return { key, state: "available", detail };
}

function NO_GRAPH(key: CapabilityKey): CapabilityCell {
  return {
    key,
    state: "not-built",
    reason: "No Explorer graph is served for this workflow, so what it writes and what it delegates to are not published.",
  };
}

export function capabilityRow(workflowId: DemoWorkflowId): CapabilityRow {
  const ref = DEMO_WORKFLOWS[workflowId];
  const start = ref.start;
  const graph = graphFor(workflowId);
  const choices = start?.choices ?? [];
  const methods = start?.methods ?? [];
  const flags = start?.flags ?? [];

  const choice = (key: string) => choices.find((c) => c.key === key);
  const upload = methods.find((m) => m.kind === "upload");
  const dryRun = flags.find((f) => f.key === "dryRun");

  const writes = graph
    ? [...new Set(graph.nodes.filter((n) => n.kind === "write").flatMap((n) => (n.system ? [n.system] : [])))]
    : [];
  const delegates = graph ? [...new Set(graph.nodes.flatMap((n) => (n.delegatesTo ? [n.delegatesTo] : [])))] : [];
  const linkedPanels = methods.flatMap((m) => (m.kind === "upload" && m.linkedPanel ? [m.linkedPanel] : []));
  const delegationTargets = [...new Set([...delegates, ...linkedPanels])];

  const cell = (key: CapabilityKey): CapabilityCell => {
    switch (key) {
      case "startable":
        return start
          ? available(key, methods.map((m) => METHOD_LABEL[m.kind]).join(" · "))
          : { key, state: "not-applicable", reason: ref.notStartable ?? absence(ref, key).reason };
      case "dryRun":
        return dryRun
          ? available(key, dryRun.methods ? `${dryRun.methods.map((m) => METHOD_LABEL[m]).join(" · ")} only` : "every start method")
          : absence(ref, key);
      case "roster":
        return choice("rosterSource") ? available(key, "roster file or per-person lookup") : absence(ref, key);
      case "workers":
        return choice("workers") ? available(key, "1 – 8, or auto") : absence(ref, key);
      case "presets": {
        const preset = choice("preset");
        return preset
          ? available(key, preset.options.map((o) => o.label).join(" · "))
          : absence(ref, key);
      }
      case "duplicateCheck":
        return flags.some((f) => f.key === "duplicateCheck") ? available(key, "refuses a second filing") : absence(ref, key);
      case "multiFile":
        return upload?.multiFile ? available(key, `several ${upload.documentNoun}s at once`) : absence(ref, key);
      case "merge":
        return upload?.merge ? available(key, `N files → one ${upload.documentNoun}`) : absence(ref, key);
      case "subSelections":
        return choices.length > 0
          ? available(key, choices.map((c) => c.label).join(" · "))
          : absence(ref, key);
      case "memberOutcomes":
        return ref.memberOutcomes
          ? available(key, ref.memberOutcomes.map((o) => o.label).join(" · "))
          : absence(ref, key);
      case "delegation":
        if (delegationTargets.length > 0) return available(key, delegationTargets.map((t) => DEMO_WORKFLOWS[t].label).join(" · "));
        return graph ? absence(ref, key) : NO_GRAPH(key);
      case "systemWrite":
        if (writes.length > 0) return available(key, writes.map((s) => s.toUpperCase()).join(" · "));
        return graph ? absence(ref, key) : NO_GRAPH(key);
    }
  };

  return { workflowId, label: ref.label, cells: CAPABILITY_SPECS.map((s) => cell(s.key)) };
}

export function capabilityMatrix(): CapabilityRow[] {
  return (Object.keys(DEMO_WORKFLOWS) as DemoWorkflowId[]).map(capabilityRow);
}

export function capabilityDryRunPosture(workflowId: DemoWorkflowId): string | undefined {
  const graph = graphFor(workflowId);
  if (!graph) return undefined;
  const posture = dryRunPosture(graph);
  if (posture === "boundary") return `stops before ${graph.dryRunBoundaryNodeId}`;
  if (posture === "no-system-write") return "writes nothing — every run is already a rehearsal";
  return "changes a system of record and honours no rehearsal";
}

export const CAPABILITY_STATE_LABEL: Record<CapabilityState, string> = {
  available: "Yes",
  "not-applicable": "N/A",
  "not-built": "Not built",
};

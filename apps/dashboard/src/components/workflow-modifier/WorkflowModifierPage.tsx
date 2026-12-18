import { useScopedState } from "@/components/hooks/useScopedState";
import type { JSX } from "react";
import { Component, useCallback, type ReactNode, useMemo, useRef, useState } from "react";
import { toast } from "@/lib/notify";
import { Loader2, Wand2 } from "lucide-react";
import { useWorkflowPresentation } from "./useWorkflowPresentation.js";
import type { WorkflowOverride } from "./useWorkflowPresentation.js";
import { useWorkflowDesign } from "./useWorkflowDesign.js";
import { useDataBank } from "./useDataBank.js";
import { EditorSidebar } from "./EditorSidebar.js";
import { DataBankSidebar } from "./DataBankSidebar.js";
import { GraphCanvas, type GraphCanvasActions } from "./graph/GraphCanvas.js";
import { groupLaneOps } from "./graph/lane-build.js";
import { buildOutlineModel } from "./graph/outline-build.js";
import { designSpecToGraph, graphToDesignSpec, mergeAddedOpsIntoModel } from "./graph/design-spec.js";
import { opToActionData } from "./graph/data-bank-dnd.js";
import type { AddedLaneOp, ActionNodeData } from "./graph/graph-types.js";
import type { DataBankOperation } from "@hr-automation/domain/workflow-design/data-bank";
import { countTotal, isDirty } from "./blueprint-helpers.js";

interface WorkflowModifierPageProps {
  /**
   * Reports the editor's unsaved-draft state up to the host. The rail uses this
   * to confirm before navigating away from a dirty editor (the "quit" guard).
   * Reports `false` on unmount so a stale dirty flag never blocks re-entry.
   */
  onDirtyChange?: (dirty: boolean) => void;
}

interface EditorFrameProps extends WorkflowModifierPageProps {
  dirty: boolean;
  children: ReactNode;
}

class EditorFrame extends Component<EditorFrameProps> {
  componentDidMount() {
    this.props.onDirtyChange?.(this.props.dirty);
  }

  componentDidUpdate(previous: EditorFrameProps) {
    const { dirty, onDirtyChange } = this.props;
    if (previous.onDirtyChange !== onDirtyChange) previous.onDirtyChange?.(false);
    else if (previous.dirty === dirty) return;
    onDirtyChange?.(dirty);
  }

  componentWillUnmount() {
    this.props.onDirtyChange?.(false);
  }

  render() {
    return <div className="flex h-full flex-1 overflow-hidden">{this.props.children}</div>;
  }
}

export function WorkflowModifierPage({
  onDirtyChange,
}: WorkflowModifierPageProps = {}): JSX.Element {
  const wp = useWorkflowPresentation();
  const wd = useWorkflowDesign(wp.selected);
  const { bank } = useDataBank();
  const [draft, setDraft] = useScopedState<WorkflowOverride>(wp.data, wp.data?.override ?? {});
  const [status, setStatus] = useScopedState(wp.data, "");
  const [reverting, setReverting] = useState(false);

  // ── Lifted canvas view controller (shared with the sidebar) ───────────────────
  const [dataFlowOn, setDataFlowOn] = useState(false);
  const [dryRunOn, setDryRunOn] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // Ops the operator dropped into step lanes from the Data Bank, keyed by bare
  // step. Design intent (no runtime override) — serialized to the scaffold.
  const designOverlay = useMemo(() => (wd.spec ? designSpecToGraph(wd.spec) : null), [wd.spec]);
  const [addedOps, setAddedOps] = useScopedState<Record<string, AddedLaneOp[]>>(designOverlay, designOverlay?.addedOps ?? {});
  const canvasActionsRef = useRef<GraphCanvasActions | null>(null);

  const dirty = isDirty(draft, wp.data?.override ?? null);

  const total = countTotal(draft);
  const addOpToStep = useCallback((step: string, op: DataBankOperation) => {
    const addedId = crypto.randomUUID().slice(0, 8);
    setAddedOps((prev) => ({
      ...prev,
      [step]: [...(prev[step] ?? []), { ...opToActionData(op), addedId }],
    }));
  }, [setAddedOps]);
  const removeAddedOp = useCallback((step: string, addedId: string) => {
    setAddedOps((prev) => {
      const next = (prev[step] ?? []).filter((o) => o.addedId !== addedId);
      const out = { ...prev };
      if (next.length) out[step] = next;
      else delete out[step];
      return out;
    });
  }, [setAddedOps]);
  const updateAddedOp = useCallback((step: string, addedId: string, patch: Partial<ActionNodeData>) => {
    setAddedOps((prev) => ({
      ...prev,
      [step]: (prev[step] ?? []).map((o) => (o.addedId === addedId ? { ...o, ...patch } : o)),
    }));
  }, [setAddedOps]);

  // Outline of the selected workflow (drives the sidebar dropdown + collapse-all).
  const workflowBank = useMemo(
    () => bank?.workflows.find((w) => w.workflow === wp.selected),
    [bank, wp.selected],
  );
  const laneOps = useMemo(
    () => groupLaneOps(workflowBank, wp.data?.base.steps ?? []),
    [workflowBank, wp.data],
  );
  const outline = useMemo(
    () => (wp.data ? buildOutlineModel(wp.data.base, draft, wp.selected ?? "", laneOps) : null),
    [wp.data, draft, wp.selected, laneOps],
  );

  const allCollapsed = !!outline && outline.laneIds.length > 0 && outline.laneIds.every((id) => collapsedIds.has(id));
  const toggleAll = useCallback(() => {
    setCollapsedIds(allCollapsed ? new Set() : new Set(outline?.laneIds ?? []));
  }, [allCollapsed, outline]);
  const toggleCollapsed = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const focusLane = useCallback((id: string) => {
    setFocusedId(id);
    canvasActionsRef.current?.focus(id);
  }, []);
  const clearFocus = useCallback(() => setFocusedId(null), []);
  const fitAll = useCallback(() => {
    setFocusedId(null);
    canvasActionsRef.current?.fit();
  }, []);

  const handleSelect = (name: string) => {
    if (name !== wp.selected) {
      setCollapsedIds(new Set());
      setFocusedId(null);
      setDataFlowOn(false);
      setDryRunOn(false);
      setAddedOps({});
    }
    wp.load(name);
    setDraft({});
    setStatus("");
  };

  const handleSave = async () => {
    const ok = await wp.save(draft);
    if (ok) {
      toast.success("Saved");
      setStatus("Saved");
    } else {
      toast.error("Save failed — check your connection");
      setStatus("Save failed — check your connection");
    }
  };

  const handleRevert = async () => {
    setReverting(true);
    try {
      const ok = await wp.revert();
      if (ok) {
        toast.success("Reverted to default");
        setStatus("Reverted to default");
      } else {
        toast.error("Revert failed");
        setStatus("Revert failed");
      }
    } finally {
      setReverting(false);
    }
  };

  const handleGenerate = async () => {
    const graph = canvasActionsRef.current?.getModel();
    if (!wp.selected || !graph) return;
    // Fold the lane-dropped ops in as step-parented action nodes so they ride the
    // scaffold. generatedAt is stamped server-side, so a placeholder is fine here.
    const model = mergeAddedOpsIntoModel(graph, addedOps);
    const spec = graphToDesignSpec(model, wp.selected, "");
    const paths = await wd.save(spec);
    if (paths) {
      toast.success("Design scaffold generated");
      setStatus(`Scaffold → ${paths.jsonPath} + ${paths.mdPath}`);
    } else {
      toast.error("Scaffold generation failed");
      setStatus("Scaffold generation failed");
    }
  };

  return (
    <EditorFrame dirty={dirty} onDirtyChange={onDirtyChange}>
      <EditorSidebar
        list={wp.list}
        selected={wp.selected}
        selectedCount={total}
        onSelect={handleSelect}
        outline={outline}
        focusedId={focusedId}
        onFocus={focusLane}
        allCollapsed={allCollapsed}
        onToggleAll={toggleAll}
        dataFlowOn={dataFlowOn}
        onToggleDataFlow={() => setDataFlowOn((v) => !v)}
        dryRunOn={dryRunOn}
        onToggleDryRun={() => setDryRunOn((v) => !v)}
        onFit={fitAll}
      />

      <main className="flex flex-1 flex-col overflow-hidden" aria-label="Workflow graph editor">
        {wp.data ? (
          <>
            <div className="relative min-h-0 flex-1">
              {wd.loaded ? (
                <GraphCanvas
                  key={`${wp.selected ?? "none"}:${wd.loaded ? "L" : "_"}`}
                  data={wp.data}
                  workflowName={wp.selected ?? ""}
                  draft={draft}
                  onDraftChange={setDraft}
                  designOverlay={designOverlay}
                  bank={bank}
                  dataFlowOn={dataFlowOn}
                  dryRunOn={dryRunOn}
                  collapsedIds={collapsedIds}
                  onToggleCollapsed={toggleCollapsed}
                  focusedId={focusedId}
                  onClearFocus={clearFocus}
                  addedOps={addedOps}
                  onAddOpToStep={addOpToStep}
                  onRemoveAddedOp={removeAddedOp}
                  onUpdateAddedOp={updateAddedOp}
                  actionsRef={canvasActionsRef}
                />
              ) : (
                <div className="flex h-full items-center justify-center" aria-live="polite">
                  <Loader2 aria-hidden className="h-4 w-4 text-muted-foreground motion-safe:animate-spin" />
                </div>
              )}
            </div>

            {/* Action bar: config (revert/save) + scaffold (generate) */}
            <div className="shrink-0 border-t border-border bg-background px-5 py-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={reverting || !wp.data?.override}
                  aria-disabled={reverting || !wp.data?.override}
                  onClick={() => {
                    void handleRevert();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary px-3 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {reverting ? (
                    <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" />
                  ) : null}
                  Revert to default
                </button>

                {dirty && !wp.saving && !reverting ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-warning" />
                    Unsaved changes
                  </span>
                ) : null}

                <span aria-live="polite" className="ml-auto truncate text-xs text-muted-foreground">
                  {status}
                </span>

                <button
                  type="button"
                  disabled={wd.saving || !wd.loaded}
                  aria-disabled={wd.saving || !wd.loaded}
                  onClick={() => {
                    void handleGenerate();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary px-3 py-1.5 text-sm text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {wd.saving ? (
                    <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" />
                  ) : (
                    <Wand2 aria-hidden className="h-3.5 w-3.5 shrink-0" />
                  )}
                  Generate scaffold
                </button>

                <button
                  type="button"
                  disabled={wp.saving || !dirty}
                  aria-disabled={wp.saving || !dirty}
                  onClick={() => {
                    void handleSave();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {wp.saving ? (
                    <Loader2 aria-hidden className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" />
                  ) : null}
                  {wp.saving ? "Saving…" : "Save changes"}
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex h-full items-center justify-center">
            <p className="text-sm text-muted-foreground">Pick a workflow to open its graph.</p>
          </div>
        )}
      </main>

      {wp.data && wd.loaded ? (
        <DataBankSidebar
          bank={bank}
          onAddOp={(op) => canvasActionsRef.current?.addActionNode(op)}
          onAddAnnotation={(kind) => canvasActionsRef.current?.addAnnotation(kind)}
        />
      ) : null}
    </EditorFrame>
  );
}

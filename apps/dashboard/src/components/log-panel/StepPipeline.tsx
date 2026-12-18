import { useCallback, useState } from "react";
import { Check, Circle, LoaderCircle, Minus, X } from "lucide-react";
import { formatStepName, formatStepDuration, type TrackerEntry } from "@/components/shared/types";
import {
  OCR_CANONICAL_STEP_ORDER as _OCR_CANONICAL_STEP_ORDER,
  OCR_RETIRED_STEP_FOLD as _OCR_RETIRED_STEP_FOLD,
} from "@hr-automation/domain/ocr-steps";
import { applyStepDisplay } from "@hr-automation/domain/workflow-presentation/step-display";
import type { StepDisplayConfig } from "@hr-automation/domain/workflow-presentation/types";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "@/components/ui/tooltip";

interface StepPipelineProps {
  steps: string[];
  currentStep: string | null;
  status: string;
  stepDurations?: Record<string, number>;
  entry?: TrackerEntry;
  stepDisplay?: StepDisplayConfig;
}

type StepStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

interface StepView {
  name: string;
  status: StepStatus;
  durationMs?: number;
}

interface AuthGroupNode {
  kind: "auth-group";
  children: StepView[];
}

type PipelineNode = StepView | AuthGroupNode;

function isAuthGroup(node: PipelineNode): node is AuthGroupNode {
  return "kind" in node && node.kind === "auth-group";
}

function groupAuthSteps(steps: StepView[]): PipelineNode[] {
  const out: PipelineNode[] = [];
  let buffer: StepView[] = [];
  for (const s of steps) {
    if (s.name.startsWith("auth:")) {
      buffer.push(s);
    } else {
      if (buffer.length > 0) {
        out.push({ kind: "auth-group", children: buffer });
        buffer = [];
      }
      out.push(s);
    }
  }
  if (buffer.length > 0) out.push({ kind: "auth-group", children: buffer });
  return out;
}

function authGroupStatus(children: StepView[]): StepStatus {
  if (children.some((c) => c.status === "failed")) return "failed";
  if (children.some((c) => c.status === "cancelled")) return "cancelled";
  if (children.every((c) => c.status === "completed")) return "completed";
  if (children.some((c) => c.status === "running")) return "running";
  return "pending";
}

function normalizeStepName(step: string): string {
  const failedIdx = step.indexOf(":failed:");
  if (failedIdx === -1) return step;
  return step.slice(0, failedIdx);
}

function pipelineStepLabel(
  step: string,
  entry: TrackerEntry | undefined,
  displayLabels: Map<string, string>,
): string {
  if (step === "awaiting-approval" && !entry?.parentRunId) return "Review";
  return displayLabels.get(step) ?? formatStepName(step);
}

export function computeAuthGroupDuration(
  children: StepView[],
): { totalMs: number; partial: boolean } | undefined {
  const known = children.filter((c) => c.durationMs !== undefined);
  if (known.length === 0) return undefined;
  const totalMs = known.reduce((sum, c) => sum + (c.durationMs ?? 0), 0);
  return { totalMs, partial: known.length < children.length };
}

const STEP_LABELS = {
  completed: "Completed", failed: "Failed", running: "Running", pending: "Pending", cancelled: "Cancelled",
} as const;
const STEP_ICONS = { completed: Check, failed: X, running: LoaderCircle, pending: Circle, cancelled: Minus };

export function computeStepViews(
  steps: string[],
  currentStep: string | null,
  status: string,
  stepDurations?: Record<string, number>,
): StepView[] {
  const isDone = status === "done";
  const isFailed = status === "failed";
  const isCancelled = isFailed && currentStep === "cancelled";

  const normalizedStep = currentStep ? normalizeStepName(currentStep) : null;
  const resolvedIdx = normalizedStep ? steps.indexOf(normalizedStep) : -1;

  const lastTimedIdx = steps.reduce(
    (max, step, i) => (stepDurations?.[step] !== undefined ? i : max),
    -1,
  );
  const cancelledAtIdx = Math.min(lastTimedIdx + 1, steps.length - 1);

  const currentIdx = isCancelled
    ? cancelledAtIdx
    : isFailed && resolvedIdx < 0
      ? 0
      : resolvedIdx;

  const awaitingIdx = steps.indexOf("awaiting-approval");
  const gateAwaitingApproval =
    awaitingIdx >= 0 &&
    normalizedStep === "awaiting-approval" &&
    (status === "running" || status === "done");

  return steps.map((step, i) => {
    const isComplete = gateAwaitingApproval ? i < awaitingIdx : isDone || i < currentIdx;
    const isCancelStep = isCancelled && i === currentIdx;
    const isActive = !isDone && !isFailed && i === currentIdx;
    const isFailedStep = isFailed && !isCancelled && i === currentIdx;
    const isPending = !isComplete && !isActive && !isFailedStep && !isCancelStep;

    let derivedStatus: StepStatus;
    if (isComplete) derivedStatus = "completed";
    else if (isCancelStep) derivedStatus = "cancelled";
    else if (isActive) derivedStatus = "running";
    else if (isFailedStep) derivedStatus = "failed";
    else derivedStatus = "pending";

    const durationMs = isPending ? undefined : stepDurations?.[step];
    return { name: step, status: derivedStatus, durationMs };
  });
}

const OCR_CANONICAL_STEP_ORDER: string[] = [..._OCR_CANONICAL_STEP_ORDER];

const OCR_RETIRED_STEP_FOLD: Record<string, string> = { ..._OCR_RETIRED_STEP_FOLD };

export function computeOcrPipelineView(
  registeredSteps: string[],
  currentStep: string | null,
  status: string,
  isDelegated: boolean,
): { steps: string[]; currentStep: string | null; status: string } {
  const hidden = new Set<string>();
  if (!isDelegated) hidden.add("awaiting-approval");
  const visible = registeredSteps.filter((s) => !hidden.has(s));

  const normalized = currentStep ? normalizeStepName(currentStep) : null;
  if (!normalized) return { steps: visible, currentStep, status };

  const folded = OCR_RETIRED_STEP_FOLD[normalized];
  if (folded && visible.includes(folded)) {
    return { steps: visible, currentStep: folded, status };
  }

  if (visible.includes(normalized)) {
    return { steps: visible, currentStep, status };
  }

  const pos = OCR_CANONICAL_STEP_ORDER.indexOf(normalized);
  if (status === "failed") {
    const before = visible.filter((s) => OCR_CANONICAL_STEP_ORDER.indexOf(s) < pos);
    return { steps: visible, currentStep: before[before.length - 1] ?? visible[0] ?? null, status };
  }
  const after = visible.find((s) => OCR_CANONICAL_STEP_ORDER.indexOf(s) > pos);
  if (after === undefined) {
    return { steps: visible, currentStep: null, status: "done" };
  }
  return { steps: visible, currentStep: after, status };
}

function detailPanel(node: HTMLElement | null) {
  return node?.closest(".relay-detail") ?? node?.parentElement ?? null;
}

export function StepPipeline({ steps, currentStep, status, stepDurations, entry, stepDisplay }: StepPipelineProps) {
  const [boundary, setBoundary] = useState<Element | null>(null);
  const panelRef = useCallback((node: HTMLElement | null) => setBoundary(detailPanel(node)), []);
  if (steps.length === 0) return null;
  const displaySteps = applyStepDisplay(steps, stepDisplay, formatStepName);
  const displayLabels = new Map(displaySteps.map((d) => [d.step, d.label]));

  const nodes = groupAuthSteps(
    computeStepViews(displaySteps.map((d) => d.step), currentStep, status, stepDurations),
  );
  return (
    <div ref={panelRef} role="group" className="relay-timeline" aria-label="Run timeline">
      <TooltipProvider delayDuration={100} skipDelayDuration={300}>
        {nodes.map((node, index) => {
          const children = isAuthGroup(node) ? node.children : [];
          const status = isAuthGroup(node) ? authGroupStatus(children) : node.status;
          const name = isAuthGroup(node) ? children[0]?.name : node.name;
          if (name === undefined) return null;
          const label = isAuthGroup(node) ? "Authenticating" : pipelineStepLabel(node.name, entry, displayLabels);
          const aggregate = isAuthGroup(node) ? computeAuthGroupDuration(children) : undefined;
          const ms = isAuthGroup(node) ? aggregate?.totalMs : node.durationMs;
          const duration = ms === undefined ? "" : formatStepDuration(ms) + (aggregate?.partial ? "+" : "");
          const stateLabel = STEP_LABELS[status];
          const timing = status === "completed" ? duration : status === "pending" ? "" : stateLabel;
          return (
            <Tooltip key={name}>
              <TooltipTrigger asChild>
                <span role="group" tabIndex={0} className="relay-stage" data-status={status}
                  aria-label={[label, stateLabel, duration].filter(Boolean).join(" · ")}>
                  <span className="relay-stage-label"><span className="truncate">{label}</span></span>
                  <span aria-hidden className="relay-stage-bar" data-testid={"step-dot-" + name} />
                  {timing && <span className="relay-stage-time">{timing}</span>}
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom" align={index > 0 && index >= nodes.length - 2 ? "end" : "start"}
                sideOffset={6} collisionBoundary={boundary} collisionPadding={6} avoidCollisions={false} className="relay-stage-tooltip">
                <div className="log-step-card" data-dense={children.length > 8 || undefined}>
                  <p className="log-step-card-head">
                    <span className="log-step-card-title">{label}</span>
                    <span className="log-step-card-meta">{[stateLabel, duration].filter(Boolean).join(" · ")}</span>
                  </p>
                  {children.length > 0 && <ol className="log-step-card-rows">
                    {children.map(child => {
                      const Icon = STEP_ICONS[child.status];
                      return <li key={child.name}>
                        <Icon aria-hidden className="size-3.5" data-status={child.status} />
                        <span className="flex-1">{child.name.replace(/^auth:/, "")}</span>
                        {child.durationMs !== undefined && <span className="text-ui-muted">{formatStepDuration(child.durationMs)}</span>}
                      </li>;
                    })}
                  </ol>}
                </div>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </TooltipProvider>
    </div>
  );
}

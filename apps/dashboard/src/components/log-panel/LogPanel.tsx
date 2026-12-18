import "../../relay/log-panel.css";
import { isDryRunEntry } from "@hr-automation/domain/queue-row-status";
import { useMemo } from "react";
import { useScopedState } from "@/components/hooks/useScopedState";
import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, CircleMinus, Clock, LoaderCircle, PanelRight, TriangleAlert } from "lucide-react";
import { StepPipeline, computeOcrPipelineView } from "./StepPipeline";
import { LogStream } from "./LogStream";
import { RunSelector } from "./RunSelector";
import { ExportMenu } from "./ExportMenu";
import { RetryButton } from "@/components/shared/RetryButton";
import { EmptyState } from "@/components/shared/EmptyState";
import { ScreenshotsPanel } from "./ScreenshotsPanel";
import { OperationScreenshotsPanel } from "./OperationScreenshotsPanel";
import { EditDataTab } from "./EditDataTab";
import { EidApprovalBanner } from "./EidApprovalBanner";
import { ViewDataPanel } from "./ViewDataPanel";
import { isDataPointLog } from "@hr-automation/domain/data-point";
import { formatTraceIdRunLabel } from "@hr-automation/domain/queue-trace-id";
import { useLogs, type CollapsedLogEntry } from "@/components/hooks/useLogs";
import { useCoordinatorAggregatedLogs } from "@/components/hooks/useCoordinatorAggregatedLogs";
import {
  COORDINATOR_LOG_SOURCE_LABEL,
  computeOperationPipelineView,
  isOperationCoordinatorRow,
  operationCoordinatorEffectiveStatus,
  type CoordinatorLogLine,
} from "./coordinator-logs";
import { resolveEntryName } from "@/components/shared/entry-display";
import { useRunEvents } from "@/components/hooks/useRunEvents";
import { useRunsForMergedEntry } from "@/components/hooks/useRunsForMergedEntry";
import { cn } from "@/lib/utils";
import type { TrackerEntry } from "@/components/shared/types";
import { formatTrackerValue, isMonospaceKey } from "@/components/shared/types";
import { deriveTrackerFallbackLog } from "./log-fallback";
import { useWorkflow } from "@/lib/workflows-context";
import { hasDelegationRole } from "@hr-automation/domain/row-archetype";

type LazySlot = ReactNode | (() => ReactNode);

interface LogPanelProps {
  entry: TrackerEntry | null;
  workflow: string;
  date: string;
  allEntries?: TrackerEntry[];
  displayNames?: Map<string, string>;
  siblings?: TrackerEntry[];
  defaultTab?: string;
  previewSlot?: LazySlot;
  previewHeaderSlot?: LazySlot;
  previewAvailable?: boolean;
  wrapPreview?: (children: ReactNode) => ReactNode;
  onDeleteEntry?: () => void;
}

export function resolveDetailEntry(
  entry: TrackerEntry,
  isViewingLiveRun: boolean,
  activeRunData: Record<string, unknown> | undefined,
): TrackerEntry | null {
  if (isViewingLiveRun) return entry;
  if (!activeRunData) return null;
  return { ...entry, data: activeRunData as TrackerEntry["data"], typedData: undefined };
}

export function deriveLogPanelFooterRunLabel(entry: TrackerEntry): string {
  const traceId = typeof entry.data?.__traceId === "string" ? entry.data.__traceId.trim() : "";
  return formatTraceIdRunLabel(traceId, entry.runOrdinal);
}

export function LogPanel({ entry, workflow, date, allEntries, displayNames, siblings, defaultTab, previewSlot, previewHeaderSlot, previewAvailable, wrapPreview, onDeleteEntry }: LogPanelProps) {
  const effectiveWorkflow = entry?.workflow ?? workflow;
  const registered = useWorkflow(effectiveWorkflow);
  const [maximized, setMaximized] = useScopedState(JSON.stringify([entry?.id, entry?.runId]), false);

  const childEntries: TrackerEntry[] = useMemo(
    () =>
      entry?.runId && allEntries
        ? allEntries.filter((e) => e.parentRunId === entry.runId && e.id !== entry.id)
        : [],
    [allEntries, entry?.id, entry?.runId],
  );
  const isOperationCoordinator = Boolean(entry && isOperationCoordinatorRow(entry));
  const registeredSteps = useMemo(() => registered?.steps ?? [], [registered]);
  const detailFields = useMemo(() => registered?.detailFields ?? [], [registered]);

  const { runs, setRuns, activeRunId, setActiveRunId, runsError } = useRunsForMergedEntry({
    entry,
    siblings,
    workflow,
    date,
  });

  const logSourceWorkflow = effectiveWorkflow;
  const activeRunForLog = runs.find((r) => r.runId === activeRunId);
  const activeItemId = activeRunForLog?.itemId || entry?.id || null;
  const handleRunDeleted = () => {
    const remainingRuns = runs.filter((run) => run.runId !== activeRunId);
    if (remainingRuns.length === 0) {
      onDeleteEntry?.();
      return;
    }
    setRuns(remainingRuns);
    setActiveRunId(remainingRuns[remainingRuns.length - 1]?.runId ?? null);
  };
  const { logs, loading: logsLoading, disconnected: logsOffline } = useLogs(logSourceWorkflow, activeItemId, activeRunId, date);
  const { events, loading: eventsLoading, disconnected: eventsOffline } = useRunEvents(logSourceWorkflow, activeItemId, activeRunId, date);
  const { active: coordinatorAggregateActive, logs: coordinatorLogs } =
    useCoordinatorAggregatedLogs({ entry, coordinatorLogs: logs, childEntries, date });
  const screenshotEventCount = useMemo(
    () => events.reduce((n, e) => (e.type === "screenshot" ? n + 1 : n), 0),
    [events],
  );
  const trackerFallbackLog = useMemo(
    () => deriveTrackerFallbackLog(entry, activeRunId),
    [entry, activeRunId],
  );
  const displayedLogs = useMemo(() => {
    if (coordinatorAggregateActive && coordinatorLogs.length > 0) {
      return coordinatorLogs;
    }
    if (!logsLoading && logs.length === 0 && trackerFallbackLog) {
      return [trackerFallbackLog];
    }
    return logs;
  }, [coordinatorAggregateActive, coordinatorLogs, logs, logsLoading, trackerFallbackLog]);

  const viewDataAvailable = useMemo(
    () => displayedLogs.some((l) => isDataPointLog(l)),
    [displayedLogs],
  );

  const sourceLabelOf = useMemo(() => {
    if (!coordinatorAggregateActive) return undefined;
    return (entry: CollapsedLogEntry): string | undefined => {
      const source = (entry as CoordinatorLogLine).source;
      return source ? COORDINATOR_LOG_SOURCE_LABEL[source] : undefined;
    };
  }, [coordinatorAggregateActive]);

  const activeRun = runs.find((r) => r.runId === activeRunId);
  const isViewingLiveRun = !activeRunId || activeRunId === entry?.runId;
  const liveEntryStatus = entry
    ? operationCoordinatorEffectiveStatus(entry, childEntries)
    : undefined;
  const runStatus = isViewingLiveRun
    ? (liveEntryStatus || entry?.status || activeRun?.status || "pending")
    : (activeRun?.status || entry?.status || "pending");
  const runStep = isViewingLiveRun
    ? (entry?.step || activeRun?.step || null)
    : (activeRun?.step || null);
  const runStepDurations = isViewingLiveRun
    ? (entry?.stepDurations ?? activeRun?.stepDurations)
    : (activeRun?.stepDurations ?? entry?.stepDurations);
  const pipeline = useMemo(() => {
    if (isOperationCoordinator && entry) {
      return computeOperationPipelineView(entry, childEntries);
    }
    if (entry?.workflow === "ocr") {
      return computeOcrPipelineView(
        registeredSteps,
        runStep,
        runStatus,
        Boolean(entry?.parentRunId),
      );
    }
    return { steps: registeredSteps, currentStep: runStep, status: runStatus };
  }, [entry, isOperationCoordinator, childEntries, registeredSteps, runStep, runStatus]);

  const allDetailFields = useMemo(
    () => detailFields.filter((f) => f.displayInGrid !== false),
    [detailFields],
  );

  const footerRunLabel = useMemo(() => {
    if (!entry) return "";
    const historicalData = !isViewingLiveRun ? activeRun?.data : undefined;
    const runOrdinal = !isViewingLiveRun ? activeRun?.runOrdinal : entry.runOrdinal;
    const labelEntry: TrackerEntry = historicalData
      ? {
          ...entry,
          runOrdinal,
          data: { ...entry.data, ...historicalData } as TrackerEntry["data"],
        }
      : { ...entry, runOrdinal };
    return deriveLogPanelFooterRunLabel(labelEntry);
  }, [entry, isViewingLiveRun, activeRun?.data, activeRun?.runOrdinal]);

  if (!entry) {
    return (
      <div className="flex-1 flex flex-col bg-card">
        <EmptyState
          icon={PanelRight}
          title="No run open"
          description={allEntries?.length ? "Select a run in the queue to see its details." : ""}
        />
      </div>
    );
  }

  const detailEntry = resolveDetailEntry(entry, isViewingLiveRun, activeRun?.data);

  const renderDetailValue = (key: string): string =>
    detailEntry ? formatTrackerValue(detailEntry, key) : "";

  const isBlankDetailValue = (value: string): boolean => {
    const trimmed = value.trim();
    return trimmed === "" || trimmed === "—";
  };

  const Skeleton = ({ className }: { className?: string }) => (
    <div className={cn("rounded bg-muted motion-safe:animate-pulse", className)} />
  );

  const showSkeleton = logsLoading && displayedLogs.length === 0;
  const hideDetailGrid =
    Boolean(previewAvailable) ||
    hasDelegationRole(entry, "dispatch") ||
    isOperationCoordinator;
  const historicalDataUnavailable = !isViewingLiveRun && !detailEntry;
  const isCancelledRun = runStatus === "failed" && runStep === "cancelled";
  const failureBanner =
    runStatus === "failed" && !isCancelledRun && entry.error ? (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5">
        <TriangleAlert aria-hidden className="h-4 w-4 shrink-0 text-destructive" />
        <p className="min-w-0 flex-1 text-[12.5px] leading-snug">
          <span className="font-semibold text-destructive">Run failed.</span>{" "}
          <span className="text-foreground/80">{entry.error}</span>
        </p>
        <RetryButton
          workflow={logSourceWorkflow}
          id={activeItemId ?? entry.id}
          runId={activeRunId ?? entry.runId ?? undefined}
          date={date}
          size="md"
        />
      </div>
    ) : undefined;

  const eidApprovalBanner =
    entry.data?.eidApproval === "pending" ? (
      <EidApprovalBanner entry={entry} workflow={logSourceWorkflow} date={date} />
    ) : undefined;

  const subject = (detailEntry ? resolveEntryName(detailEntry, displayNames) || detailEntry.id : activeItemId) ?? entry.id;
  const status = isCancelledRun ? "cancelled" : runStatus;
  const StatusIcon = status === "done" ? CircleCheck : status === "failed" ? CircleAlert :
    status === "running" ? LoaderCircle : status === "pending" ? Clock : CircleMinus;

  return (
    <div className="flex-1 flex flex-col bg-card min-w-0 min-h-0 overflow-hidden">
      <LogStream
        headingSlot={<>
          <h2 title={subject}>{subject}</h2>
          {detailEntry && isDryRunEntry(detailEntry) && <span className="relay-dry">Dry run</span>}
          <span className="relay-run-status" data-status={status}>
            <StatusIcon aria-hidden />{status === "pending" ? "Queued" : status}
          </span>
        </>}
        summarySlot={<>
          {showSkeleton ? (
            <div className="flex items-center gap-3 px-6 py-4 overflow-hidden border-b border-border">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex items-center">
                  {i > 0 && <Skeleton className="w-8 h-0.5 mx-1.5" />}
                  <Skeleton className="w-6 h-6 rounded-full" />
                  <Skeleton className="h-3 w-16 ml-1.5" />
                </div>
              ))}
            </div>
          ) : (
            <StepPipeline
              steps={pipeline.steps}
              currentStep={pipeline.currentStep}
              status={pipeline.status}
              stepDurations={isOperationCoordinator ? undefined : runStepDurations}
              entry={entry ?? undefined}
              stepDisplay={registered?.presentation?.steps}
            />
          )}

          {!hideDetailGrid && (
            historicalDataUnavailable ? (
              <div className="flex items-center gap-2 px-6 py-3 border-b border-border shrink-0 text-sm text-muted-foreground">
                <TriangleAlert aria-hidden className="h-4 w-4 shrink-0 text-warning" />
                <span>Data unavailable for this run — no fields were recorded.</span>
              </div>
            ) : (
            <div className="relay-fields flex flex-wrap shrink-0">
              {allDetailFields.map((f) => {
                const value = renderDetailValue(f.key);
                if (!showSkeleton && isBlankDetailValue(value)) return null;
                const mono = isMonospaceKey(f.key);
                return (
                  <div
                    key={f.key}
                    className="px-4 py-2 flex flex-col justify-center gap-1 overflow-hidden"
                  >
                    <div className="text-xs text-muted-foreground font-medium leading-none">
                      {f.label}
                    </div>
                    {showSkeleton ? (
                      <Skeleton className="h-4 w-20" />
                    ) : (
                      <div className={cn(
                        "text-sm truncate leading-tight",
                        mono ? "font-mono" : "font-medium",
                      )} title={value}>
                        {value}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            )
          )}

        </>}
        logs={displayedLogs}
        events={events}
        loading={logsLoading} eventsLoading={eventsLoading} logsOffline={logsOffline} eventsOffline={eventsOffline}
        footerRunLabel={footerRunLabel}
        failureBanner={failureBanner ?? eidApprovalBanner}
        sourceLabelOf={sourceLabelOf}
        screenshotsSlot={
          isOperationCoordinator ? (
            <OperationScreenshotsPanel
              members={childEntries}
              displayNames={displayNames}
              title={resolveEntryName(entry, displayNames) || entry.id}
            />
          ) : (
            <ScreenshotsPanel
              workflow={logSourceWorkflow}
              itemId={activeItemId}
              screenshotEventCount={screenshotEventCount}
              runId={activeRunId}
            />
          )
        }
        editDataAvailable={!isOperationCoordinator && detailFields.some((f) => f.editable)}
        editDataSlot={
          <EditDataTab
            workflow={logSourceWorkflow}
            entry={entry ?? null}
            runId={activeRunId}
            date={date}
          />
        }
        viewDataAvailable={viewDataAvailable}
        viewDataSlot={<ViewDataPanel logs={displayedLogs} loading={logsLoading} />}
        previewSlot={previewSlot}
        previewHeaderSlot={previewHeaderSlot}
        previewAvailable={previewAvailable}
        wrapPreview={wrapPreview}
        actionsSlot={
          <ExportMenu
            entry={entry}
            logs={displayedLogs}
            events={events}
            workflow={logSourceWorkflow}
            runId={activeRunId}
            date={date}
          />
        }
        runControlsSlot={
          <RunSelector
            runs={runs}
            activeRunId={activeRunId}
            onSelect={setActiveRunId}
            workflow={logSourceWorkflow}
            stale={runsError}
            retryTarget={{
              workflow: logSourceWorkflow,
              id: activeItemId ?? entry.id,
              runId: activeRunId ?? undefined,
              date,
            }}
            deleteTarget={onDeleteEntry && activeRunId ? {
              workflow: entry.workflow,
              id: activeItemId ?? entry.id,
              date,
              runId: activeRunId,
              onDeleted: handleRunDeleted,
            } : undefined}
          />
        }
        initialTab={defaultTab}
        maximized={maximized}
        onToggleMaximize={() => setMaximized((v) => !v)}
      />
    </div>
  );
}

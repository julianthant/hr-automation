import { createPrepDraft } from "./prep-draft.js";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Check, CheckCheck, FileScan, ImageDown, ListX, Loader2, RotateCw, UploadCloud } from "lucide-react";
import { toast } from "@/lib/notify";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { TrackerEntry } from "@/components/shared/types";
import {
  type PreviewRecord,
  type FailedPage,
} from "./types";
import { type OathPreviewRecord } from "./types";
import { FailedPageCard } from "./FailedPageCard";
import { PrepReviewPair } from "./PrepReviewPair";
import { PrepReviewMultiPair } from "./PrepReviewMultiPair";
import { PrepReviewPersonSection } from "./PrepReviewPersonSection";
import { buildI9RenderList, i9SectionPages, type I9RenderEntry } from "./i9-person-groups";
import {
  isApprovable,
  isApprovalSelectionBlocked,
  promoteManualEidMatch,
  scrubHardBlockedSelection,
} from "./approval-selection";
import {
  PrepReviewFormCard,
  PrepReviewRecordNav,
} from "./PrepReviewFormCard";
import { EmptyPagePlaceholder } from "./EmptyPagePlaceholder";
import { EcRecordView } from "./EcRecordView";
import { OathRecordView } from "./OathRecordView";
import { VerifyRecordView } from "./VerifyRecordView";
import { toReadonlyVerifyRecord } from "./readonly-record";
import {
  deriveOcrRecordLookupTracker,
  deriveRecordWorkflowPhase,
  lookupTrackerClassName,
  type OcrRecordLookupTracker,
} from "./lookup-status";
import { RecordScreenshotStrip } from "./RecordScreenshotStrip";
import type { VerifyLookupKind } from "./types";
import { PdfPagePreview } from "@/components/shared/PdfPagePreview";
import { useConfirm } from "@/components/shared/useConfirm";
import { usePrepCursor } from "@/components/hooks/usePrepCursor";
import { useTaskDependencies } from "@/components/hooks/useTaskDependencies";
import { derivePreviewApprovalGate, type PreviewPageStatus } from "./preview-gate";
import {
  isEcPreviewRecord,
  isOathPreviewRecord,
  resolveOcrConfigForEntry,
  setOcrDownstreamRenderer,
  type AnyOcrPreviewRecord,
  type OcrDownstreamConfig as OcrDownstreamConfigType,
} from "@/lib/ocr-downstream-registry";
import { cn } from "@/lib/utils";
import { overlayServerOwnedPrepFields } from "./prep-record-overlay";

export interface OcrReviewPaneProps {
  entry: TrackerEntry;
  onClose: () => void;
  onReupload?: (args: { sessionId: string; previousRunId: string }) => void;
}

export interface OcrReviewPrepProviderProps {
  active: boolean;
  entry: TrackerEntry | null;
  onClose: () => void;
  onReupload?: OcrReviewPaneProps["onReupload"];
  children: ReactNode;
}

export type OcrReviewPrepApiSnapshot = {
  active: boolean;
  toolbar: ReactNode;
  body: ReactNode;
};

const OcrReviewPrepApiContext = createContext<OcrReviewPrepApiSnapshot | null>(null);

function reviewKey(entry: TrackerEntry | null) {
  const id = entry?.id;
  return JSON.stringify([id, entry?.runId ?? id, entry && resolveOcrConfigForEntry(entry)?.formKind]);
}

export function OcrReviewPrepProvider(props: OcrReviewPrepProviderProps) {
  return <PrepSession key={reviewKey(props.active ? props.entry : null)} {...props} />;
}

function PrepSession({
  active,
  entry,
  onClose,
  onReupload,
  children,
}: OcrReviewPrepProviderProps) {
  const api = useOcrReviewPrepApi(active, entry, onClose, onReupload);
  return (
    <OcrReviewPrepApiContext.Provider value={api}>
      {children}
    </OcrReviewPrepApiContext.Provider>
  );
}

export function OcrReviewPrepToolbar() {
  const api = useContext(OcrReviewPrepApiContext);
  if (!api?.active || api.toolbar === null) return null;
  return api.toolbar;
}

export function OcrReviewPrepBody() {
  const api = useContext(OcrReviewPrepApiContext);
  if (!api?.active || api.body === null) return null;
  return api.body;
}

type AnyPreviewRecord = AnyOcrPreviewRecord;

type MergedPrepRecordRow = {
  originalIndex: number;
  record: AnyPreviewRecord;
};

function mergePrepRecordRows(
  baseRecords: ReadonlyArray<AnyPreviewRecord>,
  edits: Record<number, AnyPreviewRecord>,
  removed: ReadonlySet<number>,
): MergedPrepRecordRow[] {
  const indexSet = new Set<number>();
  baseRecords.forEach((_, i) => indexSet.add(i));
  for (const k of Object.keys(edits)) {
    const i = Number.parseInt(k, 10);
    if (Number.isFinite(i)) indexSet.add(i);
  }
  const out: MergedPrepRecordRow[] = [];
  const sortedIndices = Array.from(indexSet);
  sortedIndices.sort((a, b) => a - b);
  for (const originalIndex of sortedIndices) {
    if (removed.has(originalIndex)) continue;
    const baseRow = baseRecords[originalIndex];
    const edited = edits[originalIndex];
    const merged =
      edited !== undefined
        ? overlayServerOwnedPrepFields(baseRow, edited)
        : baseRow;
    if (merged === undefined) continue;
    out.push({
      originalIndex,
      record: scrubHardBlockedSelection(promoteManualEidMatch(baseRow, merged)),
    });
  }
  return out;
}

setOcrDownstreamRenderer("ocr", ({ record, onChange, onForceResearch, isResearching }) => {
  if (record.formKind === "oath" && isOathPreviewRecord(record)) {
    return (
      <OathRecordView
        record={record}
        onChange={(next) => onChange(next)}
        onForceResearch={onForceResearch ? (rec) => onForceResearch(rec) : undefined}
        isResearching={isResearching}
      />
    );
  }
  if (!isEcPreviewRecord(record)) {
    console.error(
      "[OcrReviewPane] ocr renderer received a record shaped for neither oath nor EC",
      { formKind: record.formKind },
    );
    return null;
  }
  return (
    <EcRecordView
      record={record}
      onChange={(next) => onChange(next)}
      onForceResearch={onForceResearch ? (rec) => onForceResearch(rec) : undefined}
      isResearching={isResearching}
    />
  );
});
setOcrDownstreamRenderer("emergency-contact", ({ record, onChange, onForceResearch, isResearching }) => {
  if (record.formKind !== "emergency-contact" || !isEcPreviewRecord(record)) {
    console.error(
      "[OcrReviewPane] emergency-contact renderer received non-EC record",
      { formKind: record.formKind },
    );
    return null;
  }
  return (
    <EcRecordView
      record={record}
      onChange={(next) => onChange(next)}
      onForceResearch={onForceResearch ? (rec) => onForceResearch(rec) : undefined}
      isResearching={isResearching}
    />
  );
});
setOcrDownstreamRenderer("oath-signature", ({ record, onChange, onForceResearch, isResearching }) => {
  if (record.formKind !== "oath" || !isOathPreviewRecord(record)) {
    console.error(
      "[OcrReviewPane] oath-signature renderer received non-oath record",
      { formKind: record.formKind },
    );
    return null;
  }
  return (
    <OathRecordView
      record={record}
      onChange={(next) => onChange(next)}
      onForceResearch={onForceResearch ? (rec) => onForceResearch(rec) : undefined}
      isResearching={isResearching}
    />
  );
});
setOcrDownstreamRenderer("verify", ({ record, onRelookup, relookupPending, lookupTracker }) =>
  "checks" in record ? (
    <VerifyRecordView
      record={record}
      onRelookup={onRelookup}
      relookupPending={relookupPending}
      lookupTracker={lookupTracker}
    />
  ) : null,
);
setOcrDownstreamRenderer("i9", ({ record, lookupTracker }) =>
  "checks" in record ? (
    <VerifyRecordView record={record} lookupTracker={lookupTracker} />
  ) : null,
);

export function OcrReviewPane(props: OcrReviewPaneProps) {
  return <StackedReview key={reviewKey(props.entry)} {...props} />;
}

function StackedReview({ entry, onClose, onReupload }: OcrReviewPaneProps) {
  const api = useOcrReviewPrepApi(true, entry, onClose, onReupload);
  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-card">
      {api.toolbar}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{api.body}</div>
    </div>
  );
}

function useOcrReviewPrepApi(
  prepActive: boolean,
  entry: TrackerEntry | null,
  onClose: () => void,
  onReupload?: OcrReviewPaneProps["onReupload"],
): OcrReviewPrepApiSnapshot {
  const sessionId = prepActive && entry ? entry.id : "";
  const runId = prepActive && entry ? (entry.runId ?? entry.id) : "";
  const cfg = useMemo(() => {
    if (!prepActive || !entry) return null;
    return resolveOcrConfigForEntry(entry);
  }, [prepActive, entry]);
  const isDelegation = Boolean(prepActive && entry && entry.parentRunId);
  const data = useMemo(
    () => (cfg && entry ? cfg.parseRow(entry.data) ?? null : null),
    [cfg, entry],
  );
  const baseRecords = useMemo(() => data?.records ?? [], [data]);
  const storageKey = cfg ? cfg.editsKey({ sessionId, runId }) : "";

  const [snapshot, publish] = useState<ReturnType<typeof createPrepDraft>["initial"]>();
  const [draft] = useState(() => createPrepDraft(storageKey, publish));
  const { edits: localEdits, removed: removedRecordIndices } = snapshot ?? draft.initial;
  const { setLocalEdits } = draft;

  const [submitting, setSubmitting] = useState(false);
  const [researchingIndices, setResearchingIndices] = useState<Set<number>>(new Set());
  const [relookupPending, setRelookupPending] = useState<Set<string>>(new Set());
  const [markedBlankPages, setMarkedBlankPages] = useState<Set<number>>(new Set());
  const {
    summary: dependencySummary,
    children: dependencyChildren,
    unknown: dependenciesUnknown,
  } = useTaskDependencies(prepActive && entry ? (entry.runId ?? entry.id) : undefined);

  const [previewStatusByPage, setPreviewStatusByPage] = useState<
    Record<number, PreviewPageStatus | undefined>
  >({});
  const [eagerLoadPreviews, setEagerLoadPreviews] = useState(false);
  const handlePreviewStatusChange = useCallback((page: number, status: PreviewPageStatus) => {
    setPreviewStatusByPage((prev) => (prev[page] === status ? prev : { ...prev, [page]: status }));
  }, []);

  const recordRows = useMemo(
    () => mergePrepRecordRows(baseRecords, localEdits, removedRecordIndices),
    [baseRecords, localEdits, removedRecordIndices],
  );

  const records: AnyPreviewRecord[] = useMemo(
    () => recordRows.map((e) => e.record),
    [recordRows],
  );

  const entryStatusForLookup = entry?.status ?? "";
  const entryStepForLookup = entry?.step;
  const lookupTrackerByIndex = useMemo(() => {
    const map = new Map<number, OcrRecordLookupTracker>();
    for (const { record, originalIndex } of recordRows) {
      map.set(
        originalIndex,
        deriveOcrRecordLookupTracker({
          record,
          originalIndex,
          entryStatus: entryStatusForLookup,
          entryStep: entryStepForLookup,
          dependencyChildren,
        }),
      );
    }
    return map;
  }, [recordRows, dependencyChildren, entryStatusForLookup, entryStepForLookup]);

  const setRecord = (index: number, next: AnyPreviewRecord): void => {
    setLocalEdits((prev) => ({ ...prev, [index]: next }));
  };

  const { confirm, confirmDialog } = useConfirm();

  const removeRecord = useCallback(async (originalIndex: number) => {
    const ok = await confirm({
      tone: "destructive",
      title: "Remove this record?",
      description: "It will be dropped from this batch before approval.",
      confirmLabel: "Remove",
    });
    if (!ok) return;
    draft.remove(originalIndex);
  }, [confirm, draft]);

  const cursorKey = cfg ? cfg.cursorKey({ sessionId, runId }) : "";
  const { containerRef, clear: clearCursor } = usePrepCursor({
    storageKey: cursorKey,
    enabled: prepActive && cfg !== null,
    recordCount: recordRows.length,
    draft,
  });

  type PageRender = I9RenderEntry<AnyPreviewRecord, FailedPage>;

  const failedPages = useMemo(() => data?.failedPages ?? [], [data]);
  const emptyPages = useMemo(() => data?.emptyPages ?? [], [data]);

  type PageRenderWithOrdinals =
    | { kind: "records"; page: number; group: Array<{ record: AnyPreviewRecord; originalIndex: number }>; ordinals: number[] }
    | (Extract<PageRender, { kind: "i9-person" }> & { ordinal: number })
    | Extract<PageRender, { kind: "failed" | "empty" }>;

  const renderList = useMemo<PageRender[]>(() => {
    if (cfg?.formKind === "i9") {
      return buildI9RenderList<AnyPreviewRecord, FailedPage>({
        recordRows,
        failedPages,
        emptyPages,
        markedBlankPages,
      });
    }
    const recordsByPage = new Map<number, Array<{ record: AnyPreviewRecord; originalIndex: number }>>();
    recordRows.forEach(({ record: r, originalIndex }) => {
      const page = (r as { sourcePage: number }).sourcePage;
      if (!recordsByPage.has(page)) recordsByPage.set(page, []);
      recordsByPage.get(page)!.push({ record: r, originalIndex });
    });
    const list: PageRender[] = [];
    for (const [page, group] of recordsByPage) list.push({ kind: "records", page, group });
    for (const fp of failedPages) list.push({ kind: "failed", page: fp.page, failedPage: fp });
    for (const p of emptyPages) {
      if (recordsByPage.has(p)) continue;
      if (markedBlankPages.has(p)) continue;
      list.push({ kind: "empty", page: p });
    }
    list.sort(
      (a, b) =>
        (a.kind === "i9-person" ? a.sortPage : a.page) - (b.kind === "i9-person" ? b.sortPage : b.page),
    );
    return list;
  }, [cfg?.formKind, recordRows, failedPages, emptyPages, markedBlankPages]);

  const renderListWithOrdinals = useMemo<PageRenderWithOrdinals[]>(() => {
    let n = 0;
    return renderList.map((item): PageRenderWithOrdinals => {
      if (item.kind === "i9-person") return { ...item, ordinal: ++n };
      if (item.kind !== "records") return item;
      const ordinals = item.group.map(() => ++n);
      return { ...item, ordinals };
    });
  }, [renderList]);

  const totalPages = data?.pageStatusSummary?.total ?? renderList.length;
  const approvableRecords = useMemo(
    () => records.filter((r) => isApprovable(r)),
    [records],
  );
  const selectedCount = useMemo(
    () => approvableRecords.filter((r) => r.selected).length,
    [approvableRecords],
  );
  const anySelected = useMemo(
    () => records.some((r) => r.selected),
    [records],
  );
  const unselectedSelectableCount = useMemo(
    () =>
      recordRows.filter(
        ({ record }) => !record.selected && !isApprovalSelectionBlocked(record),
      ).length,
    [recordRows],
  );
  const hasPendingDependencies = (dependencySummary?.pending ?? 0) > 0;

  const requiredPreviewPages = useMemo(() => i9SectionPages(renderList), [renderList]);
  const previewApprovalGate = useMemo(
    () => derivePreviewApprovalGate({
      requiredPages: requiredPreviewPages,
      previewStatusByPage,
      selectedCount,
    }),
    [requiredPreviewPages, previewStatusByPage, selectedCount],
  );

  const approveBlockedReason: string | undefined = dependenciesUnknown
    ? "Couldn't confirm background lookup status — wait for a successful check before approving."
    : hasPendingDependencies
      ? "Wait for OCR lookup retries to finish before approving."
      : failedPages.length > 0
        ? `${failedPages.length} OCR page${failedPages.length === 1 ? "" : "s"} failed extraction — retry or re-OCR before approving.`
        : previewApprovalGate.blocked
          ? previewApprovalGate.reason
          : undefined;

  async function handleForceResearch(indices: number[]) {
    setResearchingIndices(new Set(indices));
    try {
      const r = await fetch("/api/ocr/force-research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, runId, recordIndices: indices }),
      });
      if (!r.ok) {
        const body = await r.json() as { error?: string };
        toast.error("Re-research failed", { description: body.error });
      } else {
        toast.success("Re-research started");
      }
    } finally {
      setResearchingIndices(new Set());
    }
  }

  function triggerForceResearchForIndex(originalIndex: number): void {
    void handleForceResearch([originalIndex]);
  }

  const handleRelookup = useCallback(
    async (recordIndex: number, lookup: VerifyLookupKind): Promise<void> => {
      const key = `${recordIndex}:${lookup}`;
      setRelookupPending((prev) => new Set(prev).add(key));
      try {
        const r = await fetch("/api/ocr/verify-relookup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, runId, recordIndex, lookup }),
        });
        if (!r.ok) {
          const body = (await r.json()) as { error?: string };
          toast.error("Re-lookup failed", { description: body.error });
        } else {
          toast.success(lookup === "i9" ? "Re-ran I-9 signer lookup" : "Re-ran person lookup");
        }
      } catch (err) {
        toast.error("Re-lookup failed", {
          description: err instanceof Error ? err.message : "Network error",
        });
      } finally {
        setRelookupPending((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [sessionId, runId],
  );

  function addBlankRow(page: number): void {
    if (!cfg) return;
    if (cfg.formKind === "verify") return;
    const onPageCount = recordRows.filter(
      (e) => e.record.sourcePage === page,
    ).length;
    const indexSet = new Set<number>();
    baseRecords.forEach((_, i) => indexSet.add(i));
    for (const k of Object.keys(localEdits)) {
      const i = Number.parseInt(k, 10);
      if (Number.isFinite(i)) indexSet.add(i);
    }
    const nextIndex = Math.max(-1, ...indexSet) + 1;
    let blank: AnyPreviewRecord;
    if (cfg.formKind === "oath") {
      blank = {
        formKind: "oath",
        sourcePage: page,
        rowIndex: onPageCount,
        printedName: "",
        employeeId: "",
        matchState: "lookup-pending",
        matchSource: "manual",
        selected: false,
        employeeSigned: true,
        officerSigned: null,
        dateSigned: null,
        notes: [],
        documentType: "expected",
        originallyMissing: [],
        warnings: [],
      } satisfies OathPreviewRecord;
    } else {
      blank = {
        formKind: "emergency-contact",
        sourcePage: page,
        employee: { name: "", employeeId: "" },
        emergencyContact: {
          name: "",
          relationship: "",
          primary: true,
          sameAddressAsEmployee: true,
        },
        notes: [],
        matchState: "lookup-pending",
        selected: false,
        warnings: [],
        documentType: "expected",
        originallyMissing: [],
      } satisfies PreviewRecord;
    }
    setLocalEdits((prev) => ({ ...prev, [nextIndex]: blank }));
  }

  function selectAllSelectable(): void {
    setLocalEdits((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const { record, originalIndex } of recordRows) {
        if (record.selected) continue;
        if (isApprovalSelectionBlocked(record)) continue;
        next[originalIndex] = { ...record, selected: true };
        changed = true;
      }
      return changed ? next : prev;
    });
  }

  function unselectAll(): void {
    setLocalEdits((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const { record, originalIndex } of recordRows) {
        if (!record.selected) continue;
        next[originalIndex] = { ...record, selected: false };
        changed = true;
      }
      return changed ? next : prev;
    });
  }

  async function handleApprove() {
    if (submitting || !cfg) return;
    if (approveBlockedReason) {
      toast.error(approveBlockedReason);
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch(cfg.approveUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          runId,
          records: recordRows.map((e) => e.record),
        }),
      });
      const body = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        enqueued?: number;
        fannedOut?: Array<{ workflow: string; itemId: string }>;
      };
      if (!resp.ok || !body.ok) {
        toast.error("Couldn't approve batch", {
          description: body.error ?? "Server error",
        });
        setSubmitting(false);
        return;
      }
      const queued = body.enqueued ?? body.fannedOut?.length ?? selectedCount;
      toast.success(
        `Queued ${queued} record${queued === 1 ? "" : "s"}`,
      );
      if (!draft.clear()) return;
      clearCursor();
      onClose();
    } catch (err) {
      toast.error("Couldn't approve batch", {
        description: err instanceof Error ? err.message : "Network error",
      });
      setSubmitting(false);
    }
  }

  if (!prepActive || !entry) {
    return { active: false, toolbar: null, body: null };
  }

  if (!cfg) {
    return {
      active: true,
      toolbar: null,
      body: (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-muted-foreground">
          No OCR review config registered for workflow="{entry.workflow}".
        </div>
      ),
    };
  }

  if (!data) {
    return {
      active: true,
      toolbar: null,
      body: (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-muted-foreground">
          Couldn't parse prep row data.
        </div>
      ),
    };
  }

  const toolbar = (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
          <FileScan className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <h2 className="min-w-0 max-w-[min(100%,28rem)] truncate text-sm font-semibold text-foreground">
            {data.pdfOriginalName || "Prep review"}
          </h2>
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            {failedPages.length > 0 && (
              <ReocrWholePdfButton
                sessionId={sessionId}
                runId={runId}
                onSuccess={draft.clear}
              />
            )}
            {isDelegation && previewApprovalGate.pendingPages.length > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEagerLoadPreviews(true);
                }}
                disabled={eagerLoadPreviews}
                aria-label={`Load all ${previewApprovalGate.totalCount} source pages`}
                title="Fetch every source page now — approval stays blocked until each one renders"
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-secondary/40 px-2.5 text-xs font-medium leading-none text-muted-foreground",
                  "transition-colors duration-150 hover:bg-secondary hover:text-foreground",
                  "disabled:cursor-not-allowed disabled:hover:bg-secondary/40 disabled:hover:text-muted-foreground",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                )}
              >
                {eagerLoadPreviews ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
                ) : (
                  <ImageDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
                )}
                <span className="tabular-nums" aria-live="polite">
                  {eagerLoadPreviews
                    ? `Loading ${previewApprovalGate.loadedCount}/${previewApprovalGate.totalCount}`
                    : `Load all ${previewApprovalGate.totalCount} pages`}
                </span>
              </button>
            )}
            {(onReupload || isDelegation) && (
              <div className="inline-flex h-8 shrink-0 items-center rounded-lg border border-border bg-secondary/40 p-0.5">
                {isDelegation && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        selectAllSelectable();
                      }}
                      disabled={submitting || unselectedSelectableCount <= 0}
                      aria-label="Select all records"
                      title="Select every record that can be approved (skips unknown pages)"
                      className={cn(
                        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium leading-none text-muted-foreground",
                        "transition-colors duration-150 hover:bg-secondary hover:text-foreground",
                        "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      )}
                    >
                      <CheckCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Select all
                    </button>
                    <span className="mx-0.5 h-4 w-px shrink-0 bg-border" aria-hidden />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        unselectAll();
                      }}
                      disabled={submitting || !anySelected}
                      aria-label="Unselect all records"
                      title="Clear every selected record"
                      className={cn(
                        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium leading-none text-muted-foreground",
                        "transition-colors duration-150 hover:bg-secondary hover:text-foreground",
                        "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      )}
                    >
                      <ListX className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Unselect all
                    </button>
                  </>
                )}
                {onReupload && (
                  <>
                    {isDelegation && (
                      <span className="mx-0.5 h-4 w-px shrink-0 bg-border" aria-hidden />
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onReupload({ sessionId: entry.id, previousRunId: entry.runId ?? entry.id })
                      }
                      disabled={submitting}
                      aria-label="Reupload corrected PDF"
                      title="Re-upload corrected PDF — carries forward resolved EIDs from this run"
                      className={cn(
                        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium leading-none text-muted-foreground",
                        "transition-colors duration-150 hover:bg-secondary hover:text-foreground",
                        "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      )}
                    >
                      <UploadCloud className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Reupload
                    </button>
                  </>
                )}

                {isDelegation && (
                  <>
                    <span className="mx-0.5 h-4 w-px shrink-0 bg-border" aria-hidden />
                    <button
                      type="button"
                      onClick={handleApprove}
                      disabled={submitting || selectedCount <= 0 || approveBlockedReason !== undefined}
                      aria-label={`Approve ${selectedCount} ${selectedCount === 1 ? "record" : "records"}`}
                      title={approveBlockedReason}
                      className={cn(
                        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold leading-none text-primary-foreground",
                        "transition-[background-color,transform] duration-150 ease-out",
                        "hover:bg-primary/90 active:translate-y-[0.5px]",
                        "disabled:cursor-not-allowed",
                        !submitting && "disabled:opacity-50 disabled:active:translate-y-0",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      )}
                    >
                      {submitting ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
                      ) : (
                        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      )}
                      <span className="tabular-nums" aria-live="polite">
                        Approve {selectedCount}
                      </span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
  );

  const body = (
      <div ref={containerRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-secondary/30">
        <div className="space-y-5 px-6 py-5">
          {renderListWithOrdinals.map((renderEntry) => {
            if (renderEntry.kind === "failed") {
              return (
                <section
                  key={`failed-${renderEntry.page}`}
                  className="border-b border-border pb-5 last:border-b-0 last:pb-0"
                >
                  <FailedPageCard
                    failedPage={renderEntry.failedPage}
                    totalPages={totalPages}
                    sessionId={sessionId}
                    runId={runId}
                  />
                </section>
              );
            }
            if (renderEntry.kind === "empty") {
              return (
                <section
                  key={`empty-${renderEntry.page}`}
                  className="border-b border-border pb-5 last:border-b-0 last:pb-0"
                >
                  <div className="grid grid-cols-[minmax(420px,1.15fr)_minmax(360px,0.85fr)] gap-4 p-4">
                    <div className="self-start">
                      <PdfPagePreview
                        workflow={entry.workflow}
                        parentRunId={sessionId}
                        page={renderEntry.page}
                        fileId={data.pdfFileId}
                        eagerLoad={eagerLoadPreviews}
                      />
                    </div>
                    <div>
                      <EmptyPagePlaceholder
                        page={renderEntry.page}
                        totalPages={totalPages}
                        onAddRow={() => addBlankRow(renderEntry.page)}
                        onMarkBlank={() => setMarkedBlankPages((prev) => new Set(prev).add(renderEntry.page))}
                        marked={markedBlankPages.has(renderEntry.page)}
                      />
                    </div>
                  </div>
                </section>
              );
            }
            if (renderEntry.kind === "i9-person") {
              const { record, originalIndex, pages, ordinal: rowOrdinal } = renderEntry;
              return (
                <section
                  key={`person-${originalIndex}`}
                  className="border-b border-border pb-5 last:border-b-0 last:pb-0"
                >
                  <div data-pair-index={originalIndex}>
                    <PrepReviewPersonSection
                      workflow={entry.workflow}
                      parentRunId={sessionId}
                      pages={pages}
                      fileId={data.pdfFileId}
                      onPreviewStatusChange={handlePreviewStatusChange}
                      eagerLoadPreview={eagerLoadPreviews}
                      formCard={renderFormCard({
                        record,
                        cfg,
                        totalPages,
                        originalIndex,
                        rowOrdinal,
                        ocrRunId: runId,
                        lookupTracker: lookupTrackerByIndex.get(originalIndex)!,
                        researchingIndices,
                        onRelookup: handleRelookup,
                        relookupPendingKeys: relookupPending,
                        onRemoveRecord: removeRecord,
                        removeBusy: submitting,
                        readOnly: !isDelegation,
                        omitScreenshotStrip: true,
                        onChange: (next) => setRecord(originalIndex, next),
                      })}
                    />
                  </div>
                </section>
              );
            }
            const { page, group, ordinals } = renderEntry;
            if (group.length === 1) {
              const { record, originalIndex } = group[0];
              const rowOrdinal = ordinals[0];
              return (
                <section
                  key={page}
                  className="border-b border-border pb-5 last:border-b-0 last:pb-0"
                >
                  <div data-pair-index={originalIndex}>
                    <PrepReviewPair
                      workflow={entry.workflow}
                      parentRunId={sessionId}
                      page={page}
                      fileId={data.pdfFileId}
                      onPreviewStatusChange={handlePreviewStatusChange}
                      eagerLoadPreview={eagerLoadPreviews}
                      titleBar={renderFormCardNav({
                        record,
                        cfg,
                        totalPages,
                        rowOrdinal,
                        lookupTracker: lookupTrackerByIndex.get(originalIndex)!,
                        onOperationSelectedChange: (selected) =>
                          setRecord(originalIndex, { ...record, selected }),
                      })}
                      screenshotStrip={
                        !isDelegation
                          ? recordScreenshotStrip({
                              ocrRunId: runId,
                              recordIndex: originalIndex,
                              recordFormKind: record.formKind,
                              runFormType: cfg.formKind,
                              relookupPendingKeys: relookupPending,
                            })
                          : undefined
                      }
                      formCard={renderFormCard({
                        record,
                        cfg,
                        totalPages,
                        originalIndex,
                        rowOrdinal,
                        ocrRunId: runId,
                        lookupTracker: lookupTrackerByIndex.get(originalIndex)!,
                        researchingIndices,
                        onForceResearchSingle: cfg.supportsForceResearch ? triggerForceResearchForIndex : undefined,
                        onRelookup: handleRelookup,
                        relookupPendingKeys: relookupPending,
                        onRemoveRecord: removeRecord,
                        removeBusy: submitting,
                        hideHeader: true,
                        readOnly: !isDelegation,
                        omitScreenshotStrip: true,
                        onChange: (next) => setRecord(originalIndex, next),
                      })}
                    />
                  </div>
                </section>
              );
            }
            const cards = group.map(({ record, originalIndex }, rowIdx) => (
              <div key={originalIndex} data-pair-index={originalIndex}>
                {renderFormCard({
                  record,
                  cfg,
                  totalPages,
                  originalIndex,
                  rowOrdinal: ordinals[rowIdx],
                  ocrRunId: runId,
                  lookupTracker: lookupTrackerByIndex.get(originalIndex)!,
                  researchingIndices,
                  onForceResearchSingle: cfg.supportsForceResearch ? triggerForceResearchForIndex : undefined,
                  onRelookup: handleRelookup,
                  relookupPendingKeys: relookupPending,
                  onRemoveRecord: removeRecord,
                  removeBusy: submitting,
                  rowOnPage: rowIdx + 1,
                  totalRowsOnPage: group.length,
                  readOnly: !isDelegation,
                  onChange: (next) => setRecord(originalIndex, next),
                })}
              </div>
            ));
            return (
              <section
                key={page}
                className="border-b border-border pb-5 last:border-b-0 last:pb-0"
              >
                <PrepReviewMultiPair
                  workflow={entry.workflow}
                  parentRunId={sessionId}
                  page={page}
                  fileId={data.pdfFileId}
                  formCards={cards}
                  onAddRow={addBlankRow}
                  onPreviewStatusChange={handlePreviewStatusChange}
                  eagerLoadPreview={eagerLoadPreviews}
                />
              </section>
            );
          })}
        </div>
      </div>
  );

  return {
    active: true,
    toolbar,
    body: (
      <>
        {body}
        {confirmDialog}
      </>
    ),
  };
}

function ReocrWholePdfButton({ sessionId, runId, onSuccess }: { sessionId: string; runId: string; onSuccess: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleConfirm() {
    setBusy(true);
    try {
      const r = await fetch("/api/ocr/reocr-whole-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, runId }),
      });
      const body = await r.json() as { ok: boolean; recordCount?: number; error?: string };
      if (!r.ok || !body.ok) {
        toast.error("Re-OCR failed", { description: body.error ?? `HTTP ${r.status}` });
      } else {
        toast.success("Re-OCR complete", {
          description: `${body.recordCount} record${body.recordCount === 1 ? "" : "s"} extracted`,
        });
        onSuccess();
        setOpen(false);
      }
    } catch (err) {
      toast.error("Re-OCR failed", { description: err instanceof Error ? err.message : "Network error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-muted-foreground hover:bg-muted"
        >
          <FileScan className="h-3 w-3" />
          Re-OCR whole PDF
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Re-OCR the whole PDF?</DialogTitle>
          <DialogDescription>
            This sends the full PDF to Gemini in one call and replaces the records on this row.
            All per-record edits will be discarded. Use only when many pages have failed and per-page retry isn't recovering.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={busy}
            className="h-8 rounded-md border border-border px-3 text-xs text-muted-foreground hover:bg-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" />}
            {busy ? "Re-running…" : "Re-OCR whole PDF"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function pendingLookupKeysFor(keys: ReadonlySet<string>, idx: number): VerifyLookupKind[] {
  return (["person", "i9"] as VerifyLookupKind[]).filter((lk) => keys.has(`${idx}:${lk}`));
}

function renderFormCard(args: {
  record: AnyPreviewRecord;
  cfg: OcrDownstreamConfigType;
  totalPages: number;
  originalIndex: number;
  rowOrdinal: number;
  ocrRunId: string;
  lookupTracker: OcrRecordLookupTracker;
  researchingIndices: ReadonlySet<number>;
  onForceResearchSingle?: (index: number) => void;
  onRelookup?: (index: number, lookup: VerifyLookupKind) => void;
  relookupPendingKeys?: ReadonlySet<string>;
  onRemoveRecord: (index: number) => void;
  removeBusy: boolean;
  hideHeader?: boolean;
  rowOnPage?: number;
  totalRowsOnPage?: number;
  readOnly: boolean;
  omitScreenshotStrip?: boolean;
  onChange: (r: AnyPreviewRecord) => void;
}): ReactNode {
  const r = args.record;
  const sourcePage = (r as { sourcePage: number }).sourcePage;
  const pageLocation = args.totalRowsOnPage
    ? `Page ${sourcePage} of ${args.totalPages}, Row ${args.rowOnPage} of ${args.totalRowsOnPage} in pile`
    : `Page ${sourcePage} of ${args.totalPages} in pile`;
  const recordName = args.cfg.recordName(r);

  const lookupTracker = args.lookupTracker;
  const workflowStatusPhase = deriveRecordWorkflowPhase(lookupTracker);
  const matchStateBadge = renderLookupTrackerBadge(lookupTracker);
  const isUnknown = r.documentType === "unknown";
  const isResearching = args.researchingIndices.has(args.originalIndex);
  const recordRelookupPending: ReadonlySet<VerifyLookupKind> | undefined =
    args.relookupPendingKeys
      ? new Set(pendingLookupKeysFor(args.relookupPendingKeys, args.originalIndex))
      : undefined;

  const removeFromPileBanner = isUnknown ? (
    <span>
      Page {sourcePage} doesn't match the expected form template — REMOVE
      FROM PILE.
    </span>
  ) : undefined;
  const signatureBanner = renderOathSignatureBanner(r, args.cfg.hasSignature);

  const isVerify = args.cfg.formKind === "verify";
  const isI9 = args.cfg.formKind === "i9";
  const personRelookupPending = recordRelookupPending?.has("person") ?? false;
  const footerActionNode: ReactNode = isI9
    ? undefined
    : isVerify
    ? args.onRelookup
      ? (
        <button
          type="button"
          onClick={() => args.onRelookup!(args.originalIndex, "person")}
          disabled={personRelookupPending}
          title="Re-run person lookup for this record"
          aria-label="Re-run person lookup for this record"
          className={cn(
            "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground outline-none transition-colors",
            "hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card",
            "disabled:cursor-wait disabled:opacity-60",
          )}
        >
          <RotateCw className={cn("h-3.5 w-3.5", personRelookupPending && "animate-spin motion-reduce:animate-none")} aria-hidden />
        </button>
      )
      : undefined
    : args.onForceResearchSingle
      ? (
        <button
          type="button"
          onClick={() => args.onForceResearchSingle!(args.originalIndex)}
          disabled={isResearching}
          title="Re-run lookup for this record"
          aria-label="Re-run lookup for this record"
          className={cn(
            "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground outline-none transition-colors",
            "hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card",
            "disabled:cursor-wait disabled:opacity-60",
          )}
        >
          <RotateCw className={cn("h-3.5 w-3.5", isResearching && "animate-spin motion-reduce:animate-none")} aria-hidden />
        </button>
      )
      : undefined;
  const screenshotStripNode: ReactNode =
    args.readOnly && !args.omitScreenshotStrip ? (
      <RecordScreenshotStrip
        ocrRunId={args.ocrRunId}
        recordIndex={args.originalIndex}
        formKind={r.formKind}
        runFormType={args.cfg.formKind}
        refreshKey={recordRelookupPending ? recordRelookupPending.size : 0}
      />
    ) : undefined;

  const recordBody: ReactNode =
    args.readOnly && !isVerify && !isI9 ? (
      <VerifyRecordView
        record={toReadonlyVerifyRecord(r as OathPreviewRecord | PreviewRecord)}
        lookupTracker={lookupTracker}
      />
    ) : (
      args.cfg.renderEditor({
        record: r,
        onChange: (next) => args.onChange(next),
        isResearching,
        onRelookup: args.onRelookup
          ? (lookup) => args.onRelookup!(args.originalIndex, lookup)
          : undefined,
        relookupPending: recordRelookupPending,
        lookupTracker,
      })
    );

  return (
    <PrepReviewFormCard
      pageLocation={pageLocation}
      recordName={recordName}
      rowOrdinal={args.rowOrdinal}
      workflowStatusPhase={workflowStatusPhase}
      matchStateBadge={matchStateBadge}
      footerAction={footerActionNode}
      screenshotStrip={screenshotStripNode}
      onDeleteRecord={() => {
        if (args.removeBusy) return;
        void args.onRemoveRecord(args.originalIndex);
      }}
      deleteDisabled={args.removeBusy}
      documentKindChip={renderDocumentKindChip(r.formKind)}
      documentTypeBadge={
        isUnknown ? (
          <span className="inline-flex items-center gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-px font-mono text-[10px] uppercase text-destructive">
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden /> unknown
          </span>
        ) : undefined
      }
      removeFromPileBanner={removeFromPileBanner}
      signatureBanner={signatureBanner}
      selected={r.selected}
      selectedDisabled={isApprovalSelectionBlocked(r) || args.readOnly}
      hideHeader={args.hideHeader}
      onSelectedChange={(next) =>
        args.onChange({ ...r, selected: next })
      }
    >
      {recordBody}
    </PrepReviewFormCard>
  );
}

function recordScreenshotStrip(args: {
  ocrRunId: string;
  recordIndex: number;
  recordFormKind: string;
  runFormType: OcrDownstreamConfigType["formKind"];
  relookupPendingKeys?: ReadonlySet<string>;
}): ReactNode {
  const refreshKey = args.relookupPendingKeys
    ? pendingLookupKeysFor(args.relookupPendingKeys, args.recordIndex).length
    : 0;
  return (
    <RecordScreenshotStrip
      ocrRunId={args.ocrRunId}
      recordIndex={args.recordIndex}
      formKind={args.recordFormKind}
      runFormType={args.runFormType}
      refreshKey={refreshKey}
    />
  );
}

function renderFormCardNav(args: {
  record: AnyPreviewRecord;
  cfg: OcrDownstreamConfigType;
  totalPages: number;
  rowOrdinal: number;
  lookupTracker: OcrRecordLookupTracker;
  rowOnPage?: number;
  totalRowsOnPage?: number;
  onOperationSelectedChange: (selected: boolean) => void;
}): ReactNode {
  const sourcePage = (args.record as { sourcePage: number }).sourcePage;
  const pageLocation = args.totalRowsOnPage
    ? `Page ${sourcePage} of ${args.totalPages}, Row ${args.rowOnPage} of ${args.totalRowsOnPage} in pile`
    : `Page ${sourcePage} of ${args.totalPages} in pile`;
  const isUnknown = args.record.documentType === "unknown";
  return (
    <PrepReviewRecordNav
      pageLocation={pageLocation}
      recordName={args.cfg.recordName(args.record)}
      rowOrdinal={args.rowOrdinal}
      workflowStatusPhase={deriveRecordWorkflowPhase(args.lookupTracker)}
      documentKindChip={renderDocumentKindChip(args.record.formKind)}
      documentTypeBadge={
        isUnknown ? (
          <span className="rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-px font-mono text-[10px] uppercase text-destructive">
            unknown
          </span>
        ) : undefined
      }
      selected={args.record.selected}
      selectedDisabled={isApprovalSelectionBlocked(args.record)}
      onSelectedChange={args.onOperationSelectedChange}
    />
  );
}

function renderLookupTrackerBadge(tracker: OcrRecordLookupTracker): ReactNode {
  const statusLabel =
    tracker.phase === "pending"
      ? "pending"
      : tracker.phase === "running"
        ? "running"
        : tracker.phase === "failed"
          ? "failed"
          : "completed";
  return (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <span
        className={cn(
          "shrink-0 rounded-md border px-1.5 py-px font-mono text-[10px] uppercase tracking-wide",
          lookupTrackerClassName(tracker.phase),
        )}
      >
        {statusLabel}
      </span>
      {tracker.traceId ? (
        <span className="min-w-0 truncate font-mono text-[11px] lowercase tabular-nums text-muted-foreground">
          {tracker.traceId}
        </span>
      ) : null}
    </span>
  );
}

function renderDocumentKindChip(formKind: string): ReactNode {
  if (formKind === "oath") {
    return (
      <span className="rounded border border-primary/30 bg-primary/10 px-1.5 py-px font-mono text-[10px] font-medium uppercase tracking-wide text-primary">
        Oath
      </span>
    );
  }
  if (formKind === "emergency-contact") {
    return (
      <span className="rounded border border-border bg-muted px-1.5 py-px font-mono text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        Emergency Contact
      </span>
    );
  }
  if (formKind === "i9") {
    return (
      <span className="rounded border border-border bg-muted px-1.5 py-px font-mono text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        I-9
      </span>
    );
  }
  return undefined;
}

function renderOathSignatureBanner(
  r: AnyPreviewRecord,
  hasSignature: boolean,
): ReactNode {
  if (!hasSignature) return undefined;
  if (r.formKind !== "oath") return null;
  if (!("employeeSigned" in r)) return undefined;
  const oath = r;
  if (oath.employeeSigned === false) {
    return <span>Signature missing — employee did not sign.</span>;
  }
  if (oath.officerSigned === false) {
    return <span>Signature missing — authorized officer did not sign.</span>;
  }
  return undefined;
}

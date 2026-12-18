import { windowShortcuts } from "@/lib/window-shortcuts.js";
import { useCallback, useMemo, useState } from "react";
import { Camera, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, FileJson, FileText, Info, Maximize2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  Badge,
  Banner,
  BulletList,
  Button,
  Chip,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  IconButton,
  KeyValueList,
  MetaLine,
  SectionLabel,
  dsClip,
  dsElev,
  dsFocus,
  dsIcon,
  dsMotion,
  dsRadius,
  dsText,
  useToasts,
} from "./demo-ui";
import { fmtClock, type SystemKey } from "./demo-wire";
import { SYSTEM_ACCENT, type DemoRow } from "./demo-data";
import {
  CAPTURE_KIND_LABEL,
  CAPTURE_STEP_UNSCOPED,
  capturesFor,
  exportRunJson,
  exportRunLogsText,
  groupCapturesByStep,
  type DemoCapture,
  type DemoCaptureKind,
  type DemoPageExtraction,
  type DemoPageFacsimile,
} from "./demo-evidence-wire";

export function SystemChip({ system, className }: { system: SystemKey; className?: string }) {
  return (
    <span
      className={cn(
        "mr-[var(--ds-space-tight)] inline-block px-[var(--ds-space-tight)] align-[1px] font-bold",
        dsClip.token,
        dsRadius.xs,
        dsText.caps,
        SYSTEM_ACCENT[system],
        className,
      )}
    >
      {system.toUpperCase()}
    </span>
  );
}

export function SystemTag({ system, instance }: { system?: SystemKey; instance?: "prod" | "test" }) {
  if (!system) return null;
  return (
    <span className={cn("inline-flex items-center gap-[var(--ds-space-hair)]", dsText.caps, "text-[color:var(--ds-fg-muted)]")}>
      {system.toUpperCase()}
      {instance === "test" && (
        <span className="text-[color:var(--ds-status-waiting-fg)]">· TEST</span>
      )}
    </span>
  );
}

export function downloadDemoFile(filename: string, body: string, type: string): void {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const KIND_ORDER: DemoCaptureKind[] = ["error", "confirmation", "step", "form"];

export function captureAspect(capture: DemoCapture): string {
  return capture.size ? `${capture.size.w} / ${capture.size.h}` : "var(--ds-aspect-page)";
}

function captureAspectValue(capture: DemoCapture): number {
  return capture.size ? capture.size.w / capture.size.h : 612 / 792;
}

export function PageFacsimile({ page }: { page: DemoPageFacsimile }) {
  return (
    <div className="flex h-full w-full flex-col gap-[var(--ds-space-snug)] overflow-hidden bg-[var(--ds-paper-bg)] p-[var(--ds-space-cozy)] text-[color:var(--ds-paper-fg)]">
      <div className="flex shrink-0 items-start justify-between gap-[var(--ds-space-snug)] border-b border-[color:var(--ds-paper-rule)] pb-[var(--ds-space-snug)]">
        <span className="flex min-w-0 flex-col">
          <span className={cn(dsText.body, "font-semibold uppercase tracking-wide")}>{page.formTitle}</span>
          <span className={cn(dsText.meta, "text-[color:var(--ds-paper-fg-quiet)]")}>{page.agency}</span>
        </span>
        <span
          className={cn(
            dsText.meta,
            dsRadius.sm,
            "shrink-0 border border-[color:var(--ds-paper-rule)] px-[var(--ds-space-tight)] uppercase tracking-wide",
            "text-[color:var(--ds-paper-fg-quiet)]",
          )}
        >
          synthetic
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-[var(--ds-space-snug)] overflow-hidden">
        {page.sections.map((section) => (
          <div key={section.heading} className="flex min-w-0 flex-col gap-[var(--ds-space-tight)]">
            <span className={cn(dsText.meta, "font-semibold uppercase tracking-wide text-[color:var(--ds-paper-fg-quiet)]")}>
              {section.heading}
            </span>
            {section.fields.map((f) => (
              <span
                key={f.label}
                className="flex min-w-0 items-baseline gap-[var(--ds-space-snug)] border-b border-[color:var(--ds-paper-rule)] pb-[var(--ds-space-hair)]"
              >
                <span className={cn(dsText.meta, "w-[12ch] shrink-0 text-[color:var(--ds-paper-fg-quiet)]")}>{f.label}</span>
                <span className={cn(dsText.meta, "min-w-0 flex-1 truncate", f.hand && "font-medium italic")}>{f.value}</span>
              </span>
            ))}
          </div>
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-end gap-[var(--ds-space-cozy)] border-t border-[color:var(--ds-paper-rule)] pt-[var(--ds-space-snug)]">
        {page.signatures.map((s) => (
          <span key={s.label} className="flex min-w-[16ch] flex-1 flex-col">
            <span className={cn(dsText.meta, "truncate italic", !s.signedBy && "text-[color:var(--ds-paper-fg-quiet)]")}>
              {s.signedBy ?? "—"}
            </span>
            <span className="border-t border-[color:var(--ds-paper-rule)]" />
            <span className={cn(dsText.meta, "truncate text-[color:var(--ds-paper-fg-quiet)]")}>
              {s.label}
              {s.date ? ` · ${s.date}` : ""}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

function ExtractionRecord({ extraction }: { extraction: DemoPageExtraction }) {
  const unread = extraction.fields.filter((f) => f.state !== "read");
  return (
    <div className="flex min-w-0 flex-col gap-[var(--ds-space-snug)]">
      <div className="flex items-center gap-[var(--ds-space-snug)]">
        <SectionLabel className="min-w-0 truncate">Extracted fields</SectionLabel>
        <Badge tone={unread.length > 0 ? "warning" : "neutral"}>
          {unread.length > 0 ? `${extraction.fields.length - unread.length}/${extraction.fields.length}` : extraction.fields.length}
        </Badge>
      </div>
      <MetaLine
        items={[
          extraction.formKind,
          extraction.sourcePdf,
          `page ${extraction.sourcePage} of ${extraction.pageCount}`,
        ]}
      />
      <div
        className={cn(
          "flex flex-col divide-y overflow-hidden border",
          dsRadius.md,
          "divide-[color:var(--ds-border-subtle)] border-[color:var(--ds-border)]",
        )}
      >
        {extraction.fields.map((f) => (
          <div
            key={f.key}
            className="flex min-w-0 flex-col gap-[var(--ds-space-hair)] bg-[var(--ds-recess-bg)] px-[var(--ds-space-snug)] py-[var(--ds-space-tight)]"
          >
            <div className="flex min-w-0 items-baseline gap-[var(--ds-space-snug)]">
              <span className={cn(dsText.meta, "min-w-0 flex-1 truncate text-[color:var(--ds-recess-fg-quiet)]")}>
                {f.key}
              </span>
              {f.state === "read" ? (
                <span className={cn(dsText.meta, dsClip.text, "min-w-0 max-w-[18ch] text-[color:var(--ds-fg)]")}>
                  {f.value}
                </span>
              ) : (
                <Badge tone={f.state === "illegible" ? "warning" : "neutral"}>{f.state}</Badge>
              )}
            </div>
            <MetaLine
              tone="faint"
              items={[
                f.source,
                f.confidence !== undefined ? `${Math.round(f.confidence * 100)}% confident` : undefined,
              ]}
            />
            {f.reason && (
              <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>{f.reason}</span>
            )}
          </div>
        ))}
      </div>
      {extraction.notes.length > 0 && (
        <span className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
          <BulletList items={extraction.notes} />
        </span>
      )}
    </div>
  );
}

function CaptureFrame({ capture, className }: { capture: DemoCapture; className?: string }) {
  const [ruleOpen, setRuleOpen] = useState(false);
  const aspect = captureAspectValue(capture);
  const fitStyle = {
    aspectRatio: String(aspect),
    width: `min(100cqw, calc(100cqh * ${aspect}))`,
    height: `min(100cqh, calc(100cqw / ${aspect}))`,
  } as const;

  if (capture.facsimile) {
    return (
      <div
        role="img"
        aria-label={`${capture.label} — a synthetic rendering of the ${capture.extraction?.formKind ?? capture.kind} page, drawn from the extraction record beside it. Not a photograph of a real document.`}
        style={fitStyle}
        className={cn(
          "overflow-hidden border",
          dsRadius.lg,
          capture.failure
            ? "border-[length:var(--ds-border-w-rail)] border-[color:var(--ds-danger)]"
            : "border-[color:var(--ds-border)]",
          className,
        )}
      >
        <PageFacsimile page={capture.facsimile} />
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={`${capture.label} — ${capture.failure ? "failure capture" : `${capture.kind} capture`}${capture.screen ? ` of ${capture.screen}` : ""}${capture.size ? `, ${capture.size.w} × ${capture.size.h}` : ""}. The demo serves capture metadata for this frame, without a preview.`}
      style={fitStyle}
      className={cn(
        "flex flex-col items-center justify-center gap-[var(--ds-space-base)] border p-[var(--ds-space-loose)]",
        "rounded-[var(--ds-radius-lg)] bg-[var(--ds-surface-2)]",
        capture.failure
          ? "border-[length:var(--ds-border-w-rail)] border-[color:var(--ds-danger)]"
          : "border-[color:var(--ds-border)]",
        className,
      )}
    >
      <Camera aria-hidden className={cn(dsIcon.lg, "text-[color:var(--ds-fg-faint)]")} />
      <span className={cn(dsText.body, "flex items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-fg-muted)]")}>
        Capture metadata only
        <IconButton
          size="xs"
          label="Why there is no image here"
          aria-expanded={ruleOpen}
          onClick={() => setRuleOpen((v) => !v)}
          icon={<Info aria-hidden className={dsIcon.sm} />}
        />
      </span>
      {ruleOpen && (
        <span className={cn(dsText.meta, "max-w-[46ch] text-left text-[color:var(--ds-fg-muted)]")}>
          <BulletList
            items={[
              "The capture preview lives in content-addressed storage; this demo fixture carries the capture record, not that preview.",
              "Drawing a stand-in of a real system page on an evidence surface is the one thing this view must never do — a picture of a UCPath page that was never taken is exactly the fabrication the rebuild exists to stop.",
              "Everything the backend does serve about this capture is listed beside it.",
            ]}
          />
        </span>
      )}
    </div>
  );
}

export function CaptureLightbox({
  captures,
  index,
  onIndex,
  onClose,
  subject,
}: {
  captures: DemoCapture[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  subject: { label: string; trace: string };
}) {
  const capture = captures[index];
  const step = useCallback(
    (delta: number) => onIndex((index + delta + captures.length) % captures.length),
    [captures.length, index, onIndex],
  );

  const shortcuts = useMemo(() => windowShortcuts(e => {
    const handled: Record<string, () => void> = {
      ArrowRight: () => step(1),
      ArrowDown: () => step(1),
      ArrowLeft: () => step(-1),
      ArrowUp: () => step(-1),
      Home: () => onIndex(0),
      End: () => onIndex(captures.length - 1),
    };
    const run = handled[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  }, true), [captures.length, onIndex, step]);

  if (!capture) return null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="xl"
        title={`${capture.label} — capture ${index + 1} of ${captures.length}`}
        description={`${capture.failure ? "Failure capture" : `${capture.kind} capture`} · ${subject.label} · ${subject.trace}`}
      >
        <DialogBody className="@container flex min-h-0 flex-col gap-[var(--ds-space-cozy)]">
          {capture.failure && (
            <Banner tone="danger" title="This is the frame captured at the failure">
              The run was already broken when this was taken. It is the page the failure record points at.
            </Banner>
          )}

          <div ref={shortcuts} className="grid min-h-0 grid-cols-1 gap-[var(--ds-space-cozy)] @min-[52rem]:grid-cols-[minmax(0,1.75fr)_1px_minmax(16rem,0.85fr)]">
            <div className="flex min-w-0 flex-col gap-[var(--ds-space-snug)]">
              <div
                className={cn(
                  "grid min-w-0 items-center gap-[var(--ds-space-snug)] border",
                  dsRadius.lg,
                  "border-[color:var(--ds-border)] bg-[var(--ds-surface-1)]",
                  "px-[var(--ds-space-snug)]",
                  captures.length > 1
                    ? "grid-cols-[var(--ds-h-lg)_minmax(0,1fr)_var(--ds-h-lg)]"
                    : "grid-cols-1",
                )}
                style={{ height: "var(--ds-h-capture-box)" }}
              >
                {captures.length > 1 && (
                  <CaptureNavButton dir="prev" disabled={false} onClick={() => step(-1)} />
                )}
                <div
                  className="flex h-full min-h-0 min-w-0 items-center justify-center"
                  style={{ containerType: "size" }}
                >
                  <CaptureFrame capture={capture} />
                </div>
                {captures.length > 1 && (
                  <CaptureNavButton dir="next" disabled={false} onClick={() => step(1)} />
                )}
              </div>

              {captures.length > 1 && (
                <div
                  role="tablist"
                  aria-label="Captures on this run"
                  className={cn(
                    "flex shrink-0 items-center justify-center gap-[var(--ds-space-snug)] overflow-x-auto",
                    "h-[var(--ds-h-capture-thumb)]",
                  )}
                >
                  {captures.map((c, i) => (
                    <CaptureThumb
                      key={c.id}
                      capture={c}
                      index={i}
                      total={captures.length}
                      selected={i === index}
                      onSelect={() => onIndex(i)}
                    />
                  ))}
                </div>
              )}
            </div>

            <span aria-hidden className="hidden bg-[color:var(--ds-border)] @min-[52rem]:block" />

            <div
              className="flex min-w-0 flex-col gap-[var(--ds-space-snug)] overflow-y-auto"
              style={{ maxHeight: "calc(var(--ds-h-capture-box) + var(--ds-h-capture-thumb))" }}
            >
              <SectionLabel>What was recorded</SectionLabel>
              <KeyValueList
                items={[
                  ...(capture.step ? [{ key: "Step", value: capture.step }] : []),
                  ...(capture.system ? [{ key: "System", value: capture.system.toUpperCase() }] : []),
                  ...(capture.capturedAt ? [{ key: "Captured", value: fmtClock(capture.capturedAt) }] : []),
                  ...(capture.screen ? [{ key: "Screen", value: capture.screen }] : []),
                  ...(capture.pageState ? [{ key: "Page state", value: capture.pageState }] : []),
                  ...(capture.urlRedacted ? [{ key: "URL (redacted)", value: capture.urlRedacted }] : []),
                  ...(capture.size ? [{ key: "Viewport", value: `${capture.size.w} × ${capture.size.h}` }] : []),
                  ...(capture.ref ? [{ key: "Content ref", value: capture.ref }] : []),
                ]}
              />
              {capture.note && (
                <p className={cn(dsText.body, "text-[color:var(--ds-fg-secondary)]")}>{capture.note}</p>
              )}
              {capture.extraction && <ExtractionRecord extraction={capture.extraction} />}
            </div>
          </div>
        </DialogBody>

        <DialogFooter
          meta={
            <MetaLine
              tone="faint"
              items={[`${index + 1} of ${captures.length}`, "← → to page through", "Esc to close"]}
            />
          }
        >
          <DialogClose asChild>
            <Button variant="secondary">Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CaptureNavButton({
  dir,
  disabled,
  onClick,
  className,
}: {
  dir: "prev" | "next";
  disabled: boolean;
  onClick: () => void;
  className?: string;
}) {
  const Icon = dir === "prev" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={dir === "prev" ? "Previous capture" : "Next capture"}
      className={cn(
        "flex size-[var(--ds-h-lg)] shrink-0 items-center justify-center justify-self-center rounded-full border",
        "border-[color:var(--ds-border-loud)] bg-[var(--ds-surface-overlay)]",
        "text-[color:var(--ds-fg)]",
        dsElev.low,
        dsFocus,
        dsMotion.fast,
        "cursor-pointer hover:bg-[var(--ds-surface-3)]",
        "active:translate-y-px",
        "disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
    >
      <Icon aria-hidden className={dsIcon.md} />
    </button>
  );
}

function CaptureThumbFace({ capture }: { capture: DemoCapture }) {
  if (capture.facsimile) {
    return (
      <div className="pointer-events-none h-full w-full overflow-hidden bg-[var(--ds-paper-bg)]">
        <div
          className="origin-top-left"
          style={{
            width: "222%",
            height: "222%",
            transform: "scale(0.45)",
          }}
        >
          <PageFacsimile page={capture.facsimile} />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full w-full items-center justify-center bg-[var(--ds-surface-1)]">
      <Camera
        aria-hidden
        className={cn(dsIcon.sm, capture.failure ? "text-[color:var(--ds-danger)]" : "text-[color:var(--ds-fg-faint)]")}
      />
    </div>
  );
}

function CaptureThumb({
  capture,
  index,
  total,
  selected,
  onSelect,
}: {
  capture: DemoCapture;
  index: number;
  total: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const aspect = captureAspectValue(capture);
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      aria-label={`Show capture ${index + 1} of ${total} — ${capture.label}`}
      title={capture.label}
      onClick={onSelect}
      style={{
        height: "var(--ds-h-capture-thumb)",
        width: `calc(var(--ds-h-capture-thumb) * ${aspect})`,
      }}
      className={cn(
        "relative shrink-0 overflow-hidden border",
        dsRadius.md,
        dsFocus,
        dsMotion.fast,
        "active:translate-y-px",
        selected
          ? "border-[color:var(--ds-border-loud)] ring-2 ring-[color:var(--ds-ring)]"
          : "border-[color:var(--ds-border)] opacity-80 hover:opacity-100",
        capture.failure && "border-[color:var(--ds-danger)]",
      )}
    >
      <CaptureThumbFace capture={capture} />
      <span
        className={cn(
          dsText.nums,
          dsText.micro,
          "absolute bottom-[var(--ds-space-hair)] left-[var(--ds-space-hair)]",
          "rounded-[var(--ds-radius-xs)] bg-[var(--ds-surface-scrim)]",
          "px-[var(--ds-space-tight)] text-[color:var(--ds-fg)]",
        )}
      >
        {index + 1}
      </span>
    </button>
  );
}

function ReceiptCaptureCard({ capture, onOpen }: { capture: DemoCapture; onOpen: () => void }) {
  const secondary =
    capture.screen ??
    capture.pageState ??
    capture.extraction?.sourcePdf ??
    (capture.size ? `${capture.size.w} × ${capture.size.h}` : undefined);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open capture — ${capture.label}${capture.failure ? " (failure capture)" : ""}`}
      className={cn(
        "group grid min-w-0 overflow-hidden border text-left",
        "grid-cols-1 @min-[30rem]:grid-cols-[minmax(13rem,0.72fr)_minmax(0,1fr)]",
        dsRadius.lg,
        dsFocus,
        dsMotion.fast,
        "active:translate-y-px",
        capture.failure
          ? "border-[color:var(--ds-danger-border)] bg-[var(--ds-danger-quiet)] hover:brightness-110"
          : "border-[color:var(--ds-border)] bg-[var(--ds-surface-1)] hover:border-[color:var(--ds-border-loud)] hover:bg-[var(--ds-surface-3)]",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex min-h-[9.5rem] min-w-0 items-center justify-center border-b p-[var(--ds-space-base)]",
          "bg-[var(--ds-surface-2)] @min-[30rem]:border-r @min-[30rem]:border-b-0",
          capture.failure ? "border-[color:var(--ds-danger-border)]" : "border-[color:var(--ds-border-subtle)]",
        )}
      >
        <span
          className={cn(
            "relative h-[7.5rem] max-w-full overflow-hidden border bg-[var(--ds-surface-1)]",
            dsRadius.md,
            dsElev.low,
            capture.failure ? "border-[color:var(--ds-danger)]" : "border-[color:var(--ds-border)]",
          )}
          style={{ aspectRatio: captureAspect(capture) }}
        >
          <CaptureThumbFace capture={capture} />
        </span>
      </span>

      <span className="flex min-w-0 flex-col gap-[var(--ds-space-base)] p-[var(--ds-space-base)]">
        <span className="flex min-w-0 items-start gap-[var(--ds-space-snug)]">
          <span className="flex min-w-0 flex-1 flex-col gap-[var(--ds-space-hair)]">
            <span
              className={cn(
                dsText.ui,
                "truncate font-semibold",
                capture.failure ? "text-[color:var(--ds-danger)]" : "text-[color:var(--ds-fg)]",
              )}
            >
              {capture.label}
            </span>
            {secondary && (
              <span className={cn(dsText.meta, "line-clamp-2 text-[color:var(--ds-fg-secondary)]")}>{secondary}</span>
            )}
          </span>
          <Badge tone={capture.failure ? "danger" : "neutral"}>{CAPTURE_KIND_LABEL[capture.kind]}</Badge>
        </span>

        <MetaLine
          items={[
            capture.system?.toUpperCase(),
            capture.capturedAt ? fmtClock(capture.capturedAt) : undefined,
            capture.size ? `${capture.size.w} × ${capture.size.h}` : undefined,
          ]}
        />

        {capture.note && (
          <span className={cn(dsText.meta, "line-clamp-2 text-[color:var(--ds-fg-muted)]")}>{capture.note}</span>
        )}

        <span
          className={cn(
            dsText.meta,
            "mt-auto flex items-center gap-[var(--ds-space-tight)] font-medium text-[color:var(--ds-fg-secondary)]",
            "group-hover:text-[color:var(--ds-fg)]",
          )}
        >
          <Maximize2 aria-hidden className={dsIcon.sm} />
          Open full capture
        </span>
      </span>
    </button>
  );
}

export function ReceiptCapturesSection({ row }: { row: DemoRow }) {
  const captures = useMemo(() => capturesFor(row), [row]);
  const [kind, setKind] = useState<DemoCaptureKind | "all">("all");
  const [open, setOpen] = useState<number | null>(null);
  const { toast } = useToasts();

  const present = KIND_ORDER.filter((k) => captures.some((c) => c.kind === k));
  const active = present.includes(kind as DemoCaptureKind) ? kind : "all";
  const shown = active === "all" ? captures : captures.filter((c) => c.kind === active);
  const byStep = useMemo(
    () =>
      groupCapturesByStep(
        active === "all" ? captures : captures.filter((c) => c.kind === active),
        row.steps?.map((s) => s.label),
      ),
    [captures, active, row.steps],
  );

  const copyTrace = () => {
    void navigator.clipboard
      ?.writeText(row.trace)
      .then(() => toast({ tone: "success", title: "Trace id copied", description: row.trace }))
      .catch(() =>
        toast({
          tone: "danger",
          title: "Could not copy the trace id",
          description: `The browser refused clipboard access. The id is ${row.trace} — copy it from here.`,
        }),
      );
  };

  return (
    <section aria-label="Screenshot evidence" className="@container flex flex-col gap-[var(--ds-space-base)]">
      <div className="flex items-start gap-[var(--ds-space-snug)]">
        <div className="flex min-w-0 flex-1 flex-col gap-[var(--ds-space-hair)]">
          <div className="flex items-center gap-[var(--ds-space-snug)]">
            <SectionLabel className="min-w-0 truncate">Screenshots</SectionLabel>
            {captures.length > 0 && (
              <Badge tone={captures.some((c) => c.failure) ? "danger" : "neutral"}>{captures.length}</Badge>
            )}
          </div>
          <p className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
            Frames captured by this run, grouped by the step that produced them.
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Export this run"
              className={cn(
                "inline-flex shrink-0 items-center gap-[var(--ds-space-tight)] border px-[var(--ds-space-base)]",
                "h-[var(--ds-h-sm)] rounded-[var(--ds-radius-md)] border-[color:var(--ds-border)] bg-[var(--ds-surface-1)]",
                dsText.meta,
                dsFocus,
                "text-[color:var(--ds-fg-secondary)]",
              )}
            >
              <Download aria-hidden className={dsIcon.sm} />
              Export
              <ChevronDown aria-hidden className={dsIcon.sm} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[240px]">
            <DropdownMenuItem
              className={dsText.body}
              onSelect={() => {
                downloadDemoFile(`${row.trace}-logs.txt`, exportRunLogsText(row), "text/plain");
                toast({ tone: "success", title: "Logs exported", description: `${row.trace}-logs.txt — the run's own lines, nothing added.` });
              }}
            >
              <FileText aria-hidden className={cn("mr-2", dsIcon.md)} />
              Logs as .txt
            </DropdownMenuItem>
            <DropdownMenuItem
              className={dsText.body}
              onSelect={() => {
                downloadDemoFile(`${row.trace}-run.json`, exportRunJson(row), "application/json");
                toast({
                  tone: "success",
                  title: "Run exported",
                  description: `${row.trace}-run.json — the served row, its receipt, its failure record and its captures.`,
                });
              }}
            >
              <FileJson aria-hidden className={cn("mr-2", dsIcon.md)} />
              Run as .json
            </DropdownMenuItem>
            <DropdownMenuItem className={dsText.body} onSelect={copyTrace}>
              <Copy aria-hidden className={cn("mr-2", dsIcon.md)} />
              Copy the trace id
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {present.length > 1 && (
        <div className="flex flex-wrap items-center gap-[var(--ds-space-tight)]">
          <Chip label="show" selected={active === "all"} onSelect={() => setKind("all")}>
            {`All ${captures.length}`}
          </Chip>
          {present.map((k) => (
            <Chip
              key={k}
              tone={k === "error" ? "danger" : "neutral"}
              selected={active === k}
              onSelect={() => setKind(k)}
            >
              {`${CAPTURE_KIND_LABEL[k]} ${captures.filter((c) => c.kind === k).length}`}
            </Chip>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <div
          className={cn(
            "flex min-h-[9rem] flex-col items-center justify-center gap-[var(--ds-space-snug)] border bg-[var(--ds-surface-1)] p-[var(--ds-space-loose)] text-center",
            dsRadius.lg,
            "border-[color:var(--ds-border)]",
          )}
        >
          <Camera aria-hidden className={cn(dsIcon.lg, "text-[color:var(--ds-fg-faint)]")} />
          <p className={cn(dsText.body, "font-medium text-[color:var(--ds-fg-secondary)]")}>
            {captures.length === 0 ? "No screenshots captured yet" : "No screenshots match this filter"}
          </p>
          <p className={cn(dsText.meta, "max-w-[44ch] text-[color:var(--ds-fg-muted)]")}>
            {captures.length === 0
              ? "This run has not reached a step that records a frame."
              : "Choose another capture type to see the evidence recorded on this run."}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-[var(--ds-space-loose)]">
          {byStep.map((group) => (
            <div key={group.step} className="flex flex-col gap-[var(--ds-space-snug)]">
              <div className="flex items-center gap-[var(--ds-space-snug)]">
                <span
                  className={cn(
                    dsText.caps,
                    "min-w-0 truncate",
                    group.step === CAPTURE_STEP_UNSCOPED
                      ? "text-[color:var(--ds-fg-faint)]"
                      : "text-[color:var(--ds-fg-secondary)]",
                  )}
                >
                  {group.step}
                </span>
                <span aria-hidden className="h-px flex-1 bg-[var(--ds-border-subtle)]" />
                <Badge tone="neutral">{group.captures.length}</Badge>
              </div>
              <div className="grid grid-cols-1 gap-[var(--ds-space-snug)] @min-[68rem]:grid-cols-2">
                {group.captures.map((c) => (
                  <ReceiptCaptureCard
                    key={c.id}
                    capture={c}
                    onOpen={() => setOpen(captures.indexOf(c))}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {open !== null && (
        <CaptureLightbox
          captures={captures}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          subject={{ label: row.displayName ?? row.title, trace: row.trace }}
        />
      )}
    </section>
  );
}

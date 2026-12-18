import { useMediaQuery } from "@heroui/react";
import { useCallback, useId, useMemo, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowUpRight,
  Database,
  History,
  Info,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Play,
  RotateCcw,
  Save,
  TriangleAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Badge,
  Banner,
  BulletList,
  Button,
  Chip,
  ChipRow,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  Field,
  IconButton,
  LockedValue,
  KeyValueList,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Refusal,
  SectionLabel,
  Separator,
  Textarea,
  ValueField,
  Well,
  dsFocus,
  dsIcon,
  dsMotion,
  dsText,
  useToasts,
} from "./demo-ui";
import { SystemChip } from "./DemoEvidence";
import { RunSelector } from "./DemoRunIdentity";
import { actionsAt, fmtClock, plural, type ActionDescriptorWire } from "./demo-wire";
import {
  appliedCorrectionsFor,
  checkpointAge,
  checkpointBaseValue,
  checkpointFor,
  editPolicyFor,
  editPolicySummary,
  freshnessOf,
  type DemoEditLock,
} from "./demo-flows-wire";
import type { DemoActionHandler } from "./DemoActions";
import { hasRefusalCode, type DemoCommandResult } from "./demo-commands";
import { DEMO_ROWS, effectiveStatus, linkedGroupSummary, type DemoDataPoint, type DemoRow } from "./demo-data";
import { statusText } from "./demo-status";

const RAIL_STORAGE_KEY = "rebuild-demo.context-rail";

function readStoredRailOpen(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(RAIL_STORAGE_KEY) !== "closed";
  } catch {
    return true;
  }
}

const THREE_COLUMN_QUERY = "(min-width: 1280px)";

export interface ContextRailState {
  open: boolean;
  collapsed: boolean;
  setOpen: (open: boolean) => void;
  dataExpanded: boolean;
  setDataExpanded: (expanded: boolean) => void;
}

export function useContextRail(): ContextRailState {
  const [open, setOpenState] = useState(readStoredRailOpen);
  const [dataExpanded, setDataExpanded] = useState(false);
  const wide = useMediaQuery(THREE_COLUMN_QUERY, { defaultValue: true });
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    if (!next) setDataExpanded(false);
    try {
      window.localStorage.setItem(RAIL_STORAGE_KEY, next ? "open" : "closed");
    } catch (ignored) { void ignored; }
  }, []);
  return { open, collapsed: !open && wide, setOpen, dataExpanded, setDataExpanded };
}

function FeedsIntoLine({ row }: { row: DemoRow }) {
  if (!row.feedsInto) return null;
  const target = row.feedsInto.targetRunId ? DEMO_ROWS[row.feedsInto.targetRunId] : undefined;
  return (
    <div
      className={cn(
        "flex flex-col gap-[var(--ds-space-hair)] border px-[var(--ds-space-base)] py-[var(--ds-space-snug)]",
        "rounded-[var(--ds-radius-md)] border-[color:var(--ds-info-border)] bg-[var(--ds-info-bg)]",
      )}
    >
      <span className={cn(dsText.caps, "text-[color:var(--ds-info-fg)]")}>Result feeds</span>
      <span className={cn(dsText.body, "text-[color:var(--ds-fg-secondary)]")}>{row.feedsInto.label}</span>
      {target && <span className={cn(dsText.meta, dsText.nums, "text-[color:var(--ds-fg-muted)]")}>{target.trace}</span>}
    </div>
  );
}

function DirectionMark({ dir }: { dir: DemoDataPoint["dir"] }) {
  const read = dir === "read";
  const Icon = read ? ArrowDownToLine : ArrowUpFromLine;
  return (
    <span className="flex shrink-0 gap-[var(--ds-space-tight)] self-stretch">
      <span
        aria-hidden
        className={cn(
          "w-[var(--ds-border-w-emphasis)] shrink-0 self-stretch rounded-[var(--ds-radius-pill)]",
          read ? "bg-[var(--ds-read-mark)]" : "bg-[var(--ds-write-mark)]",
        )}
      />
      <Icon
        aria-hidden
        className={cn(
          dsIcon.sm,
          "mt-[var(--ds-space-hair)] shrink-0",
          read ? "text-[color:var(--ds-read-fg)]" : "text-[color:var(--ds-write-fg)]",
        )}
      />
      <span className="sr-only">{read ? "read" : "write"}</span>
    </span>
  );
}

function LedgerRow({
  point,
  base,
  value,
  policy,
  dirty,
  refreshed,
  corrected,
  onEdit,
}: {
  point: DemoDataPoint;
  base: string;
  value: string;
  policy: DemoEditLock;
  dirty: boolean;
  refreshed?: string;
  corrected?: string;
  onEdit: (next: string) => void;
}) {
  const fieldId = useId();
  const labelClass = cn(
    dsText.body,
    dsText.flush,
    "min-w-0 flex-1 truncate font-medium text-[color:var(--ds-fg-secondary)]",
  );
  return (
    <div className="flex gap-[var(--ds-space-snug)] py-[var(--ds-space-snug)]">
      <DirectionMark dir={point.dir} />
      <div className="flex min-w-0 flex-1 flex-col gap-[var(--ds-space-hair)]">
        <div className="flex items-center gap-[var(--ds-space-tight)]">
          {policy.editable ? (
            <label htmlFor={fieldId} title={point.field} className={cn(labelClass, "cursor-text")}>
              {point.field}
            </label>
          ) : (
            <span title={point.field} className={labelClass}>
              {point.field}
            </span>
          )}
          {dirty && (
            <Badge tone="warning" className="shrink-0" title="You changed this value. It is not saved yet.">
              changed
            </Badge>
          )}
          {corrected !== undefined && (
            <Badge
              tone="info"
              className="shrink-0"
              title={`You corrected this value. The run observed “${corrected}”, which is kept beside your correction on the receipt.`}
            >
              corrected
            </Badge>
          )}
          {refreshed !== undefined && (
            <Badge
              tone="info"
              className="shrink-0"
              title={`This value changed on the server: ${point.value} → ${refreshed}`}
            >
              refreshed
            </Badge>
          )}
          {point.staged && (
            <Badge
              tone="warning"
              className="shrink-0"
              title="Filled but not submitted — it goes live when the run continues"
            >
              staged
            </Badge>
          )}
          {point.unconfirmed && (
            <Badge
              tone="warning"
              className="shrink-0"
              title="Sent, but never read back — the outcome is unknown until you resolve the park"
            >
              unconfirmed
            </Badge>
          )}
          {!policy.editable && (
            <Badge className="shrink-0" title={policy.reason}>
              {policy.tag}
            </Badge>
          )}
          <SystemChip system={point.system} className="mr-0 shrink-0" />
          <span
            className={cn(dsText.micro, dsText.nums, "hidden shrink-0 text-[color:var(--ds-fg-muted)] @min-[26rem]:inline")}
          >
            {point.ts}
          </span>
        </div>

        {policy.editable ? (
          <ValueField id={fieldId} title={value} value={value} dirty={dirty} onChange={onEdit} className="w-full" />
        ) : (
          <LockedValue value={base} reason={policy.reason} className="w-full" />
        )}
      </div>
    </div>
  );
}

function DataSection({
  row,
  onAction,
  tick,
  expanded,
  onExpandedChange,
}: {
  row: DemoRow;
  onAction: DemoActionHandler;
  tick: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const { toast } = useToasts();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [seededFrom, setSeededFrom] = useState<number | null>(null);
  const [conflict, setConflict] = useState<DemoCommandResult | null>(null);
  const [refusal, setRefusal] = useState<DemoCommandResult | null>(null);
  const [baseGeneration, setBaseGeneration] = useState<number | null>(null);
  const [freshnessPending, setFreshnessPending] = useState<ActionDescriptorWire | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const cp = checkpointFor(row);
  const held = baseGeneration ?? cp.heldGeneration;
  const fresh = freshnessOf(cp, tick);
  const dataActions = actionsAt(row.actions, "data");
  const saveAction = dataActions.find((a) => a.command === "continue-with-data" || a.command === "edit-checkpoint");
  const rerunAction = dataActions.find((a) => a.command === "rerun-with-existing-data");
  const continues = saveAction?.command === "continue-with-data";

  const reads = row.data.filter((d) => d.dir === "read");
  const steps = [...new Set(row.data.map((d) => d.step))];

  const applied = appliedCorrectionsFor(row.runId);
  const baseValue = (point: DemoDataPoint) => checkpointBaseValue(cp, point, held);
  const refreshedValue = (point: DemoDataPoint) =>
    cp.correctedValues[point.field] === undefined && held >= cp.serverGeneration ? cp.freshValues[point.field] : undefined;
  const correctedFrom = (point: DemoDataPoint) =>
    cp.correctedValues[point.field] === undefined ? undefined : (applied?.observed[point.field] ?? point.value);

  const changed = reads.flatMap(d => {
    const edit = Object.hasOwn(edits, d.field) ? edits[d.field] : undefined;
    return edit !== undefined && edit !== baseValue(d) ? [{ ...d, edit }] : [];
  });

  const submitSave = (generation: number) => {
    if (!saveAction || !changed.length) return;
    const payload = { ...Object.fromEntries(changed.map(d => [d.field, d.edit])), expectedGeneration: String(generation) };
    const saved = changed.length;
    const result = onAction(row, { ...saveAction, payload });
    if (!result) return;
    if (result.state === "conflict") {
      setConflict(result);
      toast({
        tone: "warning",
        title: "Not saved — the checkpoint moved",
        description: `Your ${saved} edit${saved === 1 ? "" : "s"} are still here and are being re-offered against the values the server now holds. Nothing was overwritten.`,
      });
      return;
    }
    if (result.state === "rejected") {
      setRefusal(result);
      toast({
        tone: "danger",
        title: result.headline,
        description: `Your ${saved} edit${saved === 1 ? "" : "s"} are still here. Nothing was written to the checkpoint.`,
      });
      return;
    }
    setConflict(null);
    setRefusal(null);
    setSeededFrom(null);
    setEdits({});
    if (result.checkpoint) setBaseGeneration(result.checkpoint.generation);
    return;
  };

  const submitRerun = (payload: Record<string, string>) => {
    if (!rerunAction) return;
    const result = onAction(row, { ...rerunAction, payload });
    setFreshnessPending(null);
    setOverrideReason("");
    if (!result) return;
    if (result.state === "applied") {
      return;
    }
    setRefusal(result.state === "rejected" ? result : null);
    toast({ tone: result.state === "rejected" ? "danger" : "warning", title: result.headline, description: result.detail });
  };

  return (
    <section aria-label="Data" className="flex shrink-0 flex-col gap-[var(--ds-space-snug)]">
      <div className="flex items-center gap-[var(--ds-space-snug)]">
        <SectionLabel className="min-w-0 truncate">Extracted fields</SectionLabel>
        <Popover>
          <PopoverTrigger asChild>
            <IconButton
              size="xs"
              label="About run data"
              icon={<Info aria-hidden className={dsIcon.sm} />}
              className="text-[color:var(--ds-fg-faint)] hover:text-[color:var(--ds-fg)] data-[state=open]:text-[color:var(--ds-fg)]"
            />
          </PopoverTrigger>
          <PopoverContent title="Run data" side="bottom" align="start" width="lg">
            <div className="flex flex-col gap-[var(--ds-space-base)]">
              <KeyValueList
                items={[
                  { key: "Generation", value: String(held) },
                  { key: "Captured", value: `${checkpointAge(cp, tick)} ago` },
                  { key: "Accepted age", value: `${cp.maxAgeMin} min at ${cp.consumingNode}` },
                ]}
              />
              <BulletList
                items={[
                  "This ledger contains every field the run recorded, grouped by the workflow step that produced it.",
                  "Reads are correctable in place. Writes are shown and never edited — they are the record of what happened.",
                  `Reusing reads older than ${cp.maxAgeMin} minutes takes a reason, and the reason goes on the receipt.`,
                  continues
                    ? "Saving continues THIS run from where it stopped — same run id, same receipt."
                    : "Saving records a correction on this run. Nothing runs.",
                  "Starting a custom run uses the complete data set shown here, including your corrections, while leaving this run and its receipt unchanged.",
                  ...(editPolicySummary(row) ? [editPolicySummary(row)] : []),
                ]}
              />
            </div>
          </PopoverContent>
        </Popover>
        <IconButton
          size="sm"
          className="ml-auto"
          label={expanded ? "Narrow the data surface" : "Widen the data surface to edit"}
          onClick={() => onExpandedChange(!expanded)}
          icon={
            expanded ? (
              <Minimize2 aria-hidden className={dsIcon.md} />
            ) : (
              <Maximize2 aria-hidden className={dsIcon.md} />
            )
          }
        />
      </div>

      <FeedsIntoLine row={row} />

      {row.data.length === 0 ? (
        <p className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
          No run data recorded — this run has not extracted or written any fields yet.
        </p>
      ) : (
        <>

          {refusal && (
            <Refusal
              title={refusal.headline}
              code={hasRefusalCode(refusal) ? refusal.code : "unknown — the server refused without one"}
              outcome="nothing was written to the checkpoint"
              action={
                <Button size="sm" variant="secondary" onClick={() => setRefusal(null)}>
                  Dismiss
                </Button>
              }
            >
              {refusal.detail}
            </Refusal>
          )}

          {conflict && (
            <Banner tone="danger" title={conflict.headline} icon={<TriangleAlert aria-hidden className={dsIcon.md} />}>
              <span className="block">{conflict.detail}</span>
              {cp.movedBecause && (
                <span className={cn(dsText.meta, "mt-[var(--ds-space-tight)] block text-[color:var(--ds-fg-muted)]")}>
                  The checkpoint moved because {cp.movedBecause}.
                </span>
              )}
              <span className="mt-[var(--ds-space-base)] flex flex-col gap-[var(--ds-space-tight)]">
                {changed.map((d) => (
                  <span key={d.field} className={cn(dsText.meta, "flex flex-wrap items-center gap-[var(--ds-space-tight)]")}>
                    <span className="w-32 shrink-0 text-[color:var(--ds-fg-muted)]">{d.field}</span>
                    <Chip label="yours">{d.edit}</Chip>
                    <Chip label="server now">{cp.freshValues[d.field] ?? d.value}</Chip>
                    <button
                      type="button"
                      onClick={() => setEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== d.field)))}
                      className={cn(dsText.meta, "underline underline-offset-2 text-[color:var(--ds-fg-secondary)]", dsFocus)}
                    >
                      take the server&apos;s
                    </button>
                  </span>
                ))}
              </span>
              <span className="mt-[var(--ds-space-base)] flex flex-wrap gap-[var(--ds-space-base)]">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    setBaseGeneration(cp.serverGeneration);
                    submitSave(cp.serverGeneration);
                  }}
                >
                  {`Keep my edits and save against generation ${cp.serverGeneration}`}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setEdits({});
                    setBaseGeneration(cp.serverGeneration);
                    setConflict(null);
                  }}
                >
                  Discard my edits and load the fresh checkpoint
                </Button>
              </span>
            </Banner>
          )}

          <div className="flex flex-col gap-[var(--ds-space-base)]">
            {steps.map((step) => {
              const points = row.data.filter((d) => d.step === step);
              return (
                <Well key={step} className="overflow-hidden p-0">
                  <div className="flex min-h-[var(--ds-h-sm)] items-center px-[var(--ds-space-base)] py-[var(--ds-space-tight)]">
                    <span className={cn(dsText.caps, dsText.flush, "min-w-0 truncate text-[color:var(--ds-fg-secondary)]")}>{step}</span>
                  </div>
                  <div className="border-t border-[color:var(--ds-recess-border)] bg-[var(--ds-surface-1)]">
                    {points.map((d, i) => {
                      const base = baseValue(d);
                      const value = edits[d.field] ?? base;
                      return (
                        <div
                          key={`${d.field}-${i}`}
                          className={cn(
                            "px-[var(--ds-space-base)]",
                            i > 0 && "border-t border-[color:var(--ds-border-subtle)]",
                          )}
                        >
                          <LedgerRow
                            point={d}
                            base={base}
                            value={value}
                            policy={editPolicyFor(row, d)}
                            dirty={value !== base}
                            refreshed={refreshedValue(d)}
                            corrected={correctedFrom(d)}
                            onEdit={(next) => setEdits((prev) => ({ ...prev, [d.field]: next }))}
                          />
                        </div>
                      );
                    })}
                  </div>
                </Well>
              );
            })}
          </div>

          {fresh.stale && (
            <p className={cn(dsText.meta, "text-[color:var(--ds-status-waiting-fg)]")}>
              Captured {checkpointAge(cp, tick)} ago — older than the {fresh.maxAgeMin}m limit. Reusing them takes an override.
            </p>
          )}

          {(saveAction || rerunAction) && (
            <Well className="flex flex-col gap-[var(--ds-space-snug)] p-[var(--ds-space-snug)]">
              <div className="grid grid-cols-2 gap-[var(--ds-space-snug)]">
                <p aria-live="polite" className={cn(dsText.meta, "col-span-2 text-[color:var(--ds-fg-muted)]")}>
                  {changed.length > 0
                    ? `${changed.length} value${changed.length === 1 ? "" : "s"} changed, not saved yet.`
                    : seededFrom !== null
                      ? `Loaded the values from run #${seededFrom} — they match what this run holds.`
                      : "No unsaved changes."}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  icon={<History aria-hidden className={dsIcon.sm} />}
                  onClick={() => {
                    setSeededFrom(Math.max(row.run - 1, 1));
                    setEdits(
                      Object.fromEntries(
                        reads
                          .filter((f) => editPolicyFor(row, f).editable)
                          .slice(0, 2)
                          .map((f) => [f.field, baseValue(f)]),
                      ),
                    );
                  }}
                >
                  Load prior run
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  icon={<RotateCcw aria-hidden className={dsIcon.sm} />}
                  disabled={changed.length === 0 && seededFrom === null}
                  onClick={() => {
                    setEdits({});
                    setSeededFrom(null);
                  }}
                >
                  Reset edits
                </Button>
                {saveAction && (
                  <Button
                    size="sm"
                    variant={saveAction.intent === "primary" ? "primary" : "secondary"}
                    className={cn("w-full", !rerunAction && "col-start-2")}
                    icon={continues ? <Play aria-hidden className={dsIcon.sm} /> : <Save aria-hidden className={dsIcon.sm} />}
                    disabled={changed.length === 0}
                    title={saveAction.detail}
                    onClick={() => submitSave(held)}
                  >
                    {saveAction.label}
                  </Button>
                )}
                {rerunAction && (
                  <Button
                    size="sm"
                    variant={rerunAction.intent === "primary" ? "primary" : "secondary"}
                    className={cn("w-full", !saveAction && "col-start-2")}
                    icon={<Play aria-hidden className={dsIcon.sm} />}
                    title={rerunAction.detail}
                    onClick={() => (fresh.stale ? setFreshnessPending(rerunAction) : submitRerun({ freshness: "within-limit" }))}
                  >
                    {rerunAction.label}
                  </Button>
                )}
              </div>
            </Well>
          )}
        </>
      )}

      <Dialog open={Boolean(freshnessPending)} onOpenChange={(next) => !next && setFreshnessPending(null)}>
        <DialogContent
          size="md"
          title="These values are older than the next write accepts"
          description={`Captured ${checkpointAge(cp, tick)} ago. The ${cp.consumingNode} node accepts reads up to ${cp.maxAgeMin} minutes old, so reusing them is a decision, not a default.`}
        >
          <DialogBody className="flex flex-col gap-[var(--ds-space-cozy)]">
            <Well>
              <ChipRow>
              <Chip label="captured">{fmtClock(cp.capturedAt)}</Chip>
              <Chip label="age" tone="warning">{`${fresh.ageMin}m`}</Chip>
              <Chip label="limit">{`${fresh.maxAgeMin}m`}</Chip>
              <Chip label="consumed by">{fresh.consumingNode}</Chip>
              </ChipRow>
            </Well>
            <Field
              label="Why reuse them?"
              description="Recorded on the new run's receipt beside every reused value, so a replay is never mistaken for a fresh observation."
            >
              <Textarea
                rows={2}
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Kuali is read-only until 5 PM; these values were confirmed against the paper form this morning."
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setFreshnessPending(null)}>
              Cancel
            </Button>
            <Button
              variant="dangerGhost"
              disabled={overrideReason.trim().length < 8}
              onClick={() => submitRerun({ freshness: "override", reason: overrideReason.trim() })}
            >
              Override — reuse these values
            </Button>
            <Button variant="primary" onClick={() => submitRerun({ freshness: "re-read" })}>
              Re-read live instead
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function DelegationLinks({ row, onOpenPanel }: { row: DemoRow; onOpenPanel: (workflow: string, id: string) => void }) {
  const linkedTarget = row.reviewRunId ?? row.reviewOf ?? row.linkedParentId;
  const linked = linkedGroupSummary(row);
  const target = linkedTarget ? DEMO_ROWS[linkedTarget] : undefined;
  if (!target && !linked) return null;

  const linkClass = cn(
    "flex w-full cursor-pointer items-start gap-[var(--ds-space-snug)] border text-left",
    "px-[var(--ds-space-base)] py-[var(--ds-space-snug)] rounded-[var(--ds-radius-md)]",
    dsText.body,
    dsFocus,
    dsMotion.fast,
    "border-[color:var(--ds-recess-border)] bg-[var(--ds-recess-bg)] text-[color:var(--ds-fg-muted)]",
    "hover:text-[color:var(--ds-fg)]",
  );

  return (
    <section aria-label="Delegation" className="flex flex-col gap-[var(--ds-space-snug)]">
      <SectionLabel>Delegation</SectionLabel>
      {target && linkedTarget && (
        <button type="button" onClick={() => onOpenPanel(target.wfLabel, linkedTarget)} className={linkClass}>
          <span className="min-w-0 flex-1">
            {row.reviewRunId
              ? `OCR Review · ${statusText(effectiveStatus(target)).toLowerCase()} — records live there (${plural(DEMO_ROWS[row.reviewRunId]?.records?.length ?? 0, "person", "people")})`
              : row.reviewOf
                ? `${target.wfLabel} · ${statusText(effectiveStatus(target)).toLowerCase()} — the packet that delegated this`
                : `${target.wfLabel} · ${statusText(effectiveStatus(target)).toLowerCase()} — the run that asked for this one`}
          </span>
          <ArrowUpRight aria-hidden className={cn(dsIcon.sm, "mt-px shrink-0")} />
        </button>
      )}
      {linked && (
        <button type="button" onClick={() => onOpenPanel(linked.panel, linked.targetId)} className={linkClass}>
          <span className="min-w-0 flex-1">
            {linked.panel} ·{" "}
            {(() => {
              const child = DEMO_ROWS[linked.targetId];
              if (linked.total === 1 && child) return statusText(effectiveStatus(child)).toLowerCase();
              return linked.done === linked.total ? "done" : `${linked.done} done`;
            })()}{" "}
            — {linked.total === 1 ? "it runs" : "each runs"} in that panel, counted there and not here
          </span>
          <ArrowUpRight aria-hidden className={cn(dsIcon.sm, "mt-px shrink-0")} />
        </button>
      )}
    </section>
  );
}

export function ContextRailSpine({ row, onOpen, className }: { row: DemoRow; onOpen: () => void; className?: string }) {
  return (
    <aside
      aria-label="Run data, collapsed"
      className={cn(
        "flex min-h-0 flex-col items-center gap-[var(--ds-space-base)] overflow-hidden border pb-[var(--ds-space-base)]",
        "border-[color:var(--ds-border)] bg-[var(--ds-surface-1)] rounded-[var(--ds-radius-lg)]",
        className,
      )}
    >
      <span className="flex h-[var(--ds-h-bar)] shrink-0 items-center">
        <IconButton
          label="Show run data — extracted fields, attempts and delegation"
          size="sm"
          onClick={onOpen}
          icon={<PanelRightOpen aria-hidden className={dsIcon.md} />}
        />
      </span>
      <span className={cn(dsText.caps, "[writing-mode:vertical-rl] text-[color:var(--ds-fg-muted)]")}>Run data</span>
      <span className={cn(dsText.micro, dsText.nums, "[writing-mode:vertical-rl] text-[color:var(--ds-fg-faint)]")}>
        {plural(row.data.length, "field")}
      </span>
    </aside>
  );
}

export function ContextRail({
  row,
  onOpenPanel,
  onAction,
  onClose,
  tick,
  dataExpanded,
  onDataExpandedChange,
  className,
}: {
  row: DemoRow;
  onOpenPanel: (workflow: string, id: string) => void;
  onAction: DemoActionHandler;
  onClose: () => void;
  tick: number;
  dataExpanded: boolean;
  onDataExpandedChange: (expanded: boolean) => void;
  className?: string;
}) {
  const sections = useMemo(
    () => ({
      hasDelegation: Boolean(row.reviewRunId ?? row.reviewOf ?? row.linkedParentId) || Boolean(linkedGroupSummary(row)),
      hasAttempts: (row.lineage?.attempts.length ?? 1) > 1,
    }),
    [row],
  );

  return (
    <aside
      aria-label="Run data"
      className={cn(
        "@container flex min-h-0 min-w-0 flex-col overflow-hidden border",
        "border-[color:var(--ds-border)] bg-[var(--ds-surface-1)] rounded-[var(--ds-radius-lg)]",
        className,
      )}
    >
      <header
        className={cn(
          "flex shrink-0 items-center gap-[var(--ds-space-snug)] border-b px-[var(--ds-space-cozy)]",
          "min-h-[var(--ds-h-bar)] border-[color:var(--ds-border)]",
        )}
      >
        <Database aria-hidden className={cn(dsIcon.md, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
        <span className={cn(dsText.title, "min-w-0 truncate font-semibold text-[color:var(--ds-fg)]")}>
          {dataExpanded ? "Run data · editing" : "Run data"}
        </span>
        <IconButton
          label="Hide run data"
          size="sm"
          className="ml-auto"
          onClick={onClose}
          icon={<PanelRightClose aria-hidden className={dsIcon.md} />}
        />
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-[var(--ds-space-cozy)] overflow-y-auto px-[var(--ds-space-cozy)] py-[var(--ds-space-cozy)]">
        <DataSection key={row.id}
          row={row}
          onAction={onAction}
          tick={tick}
          expanded={dataExpanded}
          onExpandedChange={onDataExpandedChange}
        />

        {!dataExpanded && (
          <>
            {sections.hasAttempts && (
              <>
                <Separator />
                <section aria-label="Attempts" className="flex flex-col gap-[var(--ds-space-snug)]">
                  <SectionLabel>Attempts</SectionLabel>
                  <RunSelector key={JSON.stringify([row.id, row.lineage?.attempts.length])} row={row} />
                </section>
              </>
            )}
            {sections.hasDelegation && (
              <>
                <Separator />
                <DelegationLinks row={row} onOpenPanel={onOpenPanel} />
              </>
            )}
          </>
        )}

        {dataExpanded && (
          <p className={cn(dsText.meta, "text-[color:var(--ds-fg-muted)]")}>
            Attempts and delegation are hidden while you edit — narrow the surface to bring them back.
          </p>
        )}
      </div>
    </aside>
  );
}

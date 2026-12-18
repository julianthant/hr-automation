import { useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, FlaskConical, History, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Badge,
  BulletList,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  Field,
  IconButton,
  Input,
  KeyValueList,
  MetaLine,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SectionLabel,
  Well,
  dsIcon,
  dsText,
} from "./demo-ui";
import { StatusBadge } from "./demo-status";
import { attemptDuration, attemptTrace, fmtElapsed, type DemoRerunDiffEntry, type DemoRow } from "./demo-data";
import { DEMO_APP_VERSION, fmtVersionTag, workflowVersionTag, type ActionDescriptorWire } from "./demo-wire";

export function RunProvenanceBar({ row }: { row: DemoRow }) {
  const testSystems = Object.entries(row.resolvedInstance).filter(([, v]) => v === "test");
  const ranVersion = fmtVersionTag({ major: row.workflowVersion, minor: row.workflowMinorVersion });
  const shapeMoved = row.workflowVersion !== row.workflow.version;
  const staleApp = row.appVersion !== DEMO_APP_VERSION;

  return (
    <span className="flex min-w-0 shrink-0 items-center gap-[var(--ds-space-snug)]">
      <span
        title={
          shapeMoved
            ? `Ran under ${row.workflow.label} ${ranVersion}; runs are served by ${workflowVersionTag(row.workflow)} now. The run's SHAPE moved, so these are not comparable — a retry would replay retired code.`
            : `${row.workflow.label} ${ranVersion} — the version currently serving runs.`
        }
        className={cn(
          dsText.meta,
          dsText.nums,
          "shrink-0",
          shapeMoved ? "text-[color:var(--ds-status-waiting-fg)]" : "text-[color:var(--ds-fg-muted)]",
        )}
      >
        {ranVersion}
      </span>

      {row.dryRun && (
        <span
          title="A rehearsal: it read every system and wrote to none. The receipt says what it WOULD have written."
          className={cn(dsText.meta, "inline-flex shrink-0 items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-info-fg)]")}
        >
          <FlaskConical aria-hidden className={dsIcon.sm} />
          dry run
        </span>
      )}
      {testSystems.length > 0 && (
        <span
          title={`Ran against the TEST instance of ${testSystems.map(([k]) => k).join(", ")} — nothing here reached production.`}
          className={cn(
            dsText.meta,
            "inline-flex shrink-0 items-center gap-[var(--ds-space-tight)] text-[color:var(--ds-status-waiting-fg)]",
          )}
        >
          <TriangleAlert aria-hidden className={dsIcon.sm} />
          test
        </span>
      )}

      <Popover>
        <PopoverTrigger asChild>
          <IconButton size="xs" label="Run provenance" icon={<Info aria-hidden className={dsIcon.sm} />} />
        </PopoverTrigger>
        <PopoverContent title="Provenance" description={row.trace} width="lg" side="top" align="end">
          <div className="flex flex-col gap-[var(--ds-space-base)]">
            <KeyValueList
              items={[
                { key: "Workflow", value: `${row.workflow.label} ${ranVersion}`, tone: shapeMoved ? "warning" : "default" },
                { key: "App build", value: row.appVersion, tone: staleApp ? "warning" : "default" },
                { key: "Requested by", value: row.requestedBy },
                { key: "Priority", value: row.priority },
                ...(row.displayName ? [{ key: "Named", value: row.displayName }] : []),
                ...Object.entries(row.resolvedInstance).map(([system, instance]) => ({
                  key: system,
                  value: instance,
                  tone: instance === "test" ? ("warning" as const) : ("default" as const),
                })),
              ]}
            />
            <BulletList
              items={[
                row.priority === "bulk"
                  ? "Bulk yields the worker to anything interactive — a 50-person packet must never make one urgent separation wait."
                  : "Interactive takes a worker ahead of bulk work.",
                shapeMoved
                  ? `This run's SHAPE is a prior major. It is not comparable with a ${workflowVersionTag(row.workflow)} run, and a retry would replay retired code.`
                  : "The MAJOR digit is the run's shape; the minor is presentation, so a row one minor behind is still the same run.",
                staleApp
                  ? `Served by app ${row.appVersion}; this dashboard is ${DEMO_APP_VERSION}. The app build is the other half of the archive key.`
                  : `Served by the app build this dashboard is running (${DEMO_APP_VERSION}), which is why it is stated once on the Sessions bar rather than on every run.`,
                ...(row.displayName
                  ? [`Named by you. The subject is still ${row.title} and the trace id ${row.trace} is unchanged — history matches either way.`]
                  : []),
              ]}
            />
            {row.preset && (
              <div className="flex min-w-0 flex-col gap-[var(--ds-space-tight)]">
                <SectionLabel>
                  {row.preset.source} “{row.preset.name}” — merged at enqueue
                </SectionLabel>
                <dl className="grid grid-cols-[minmax(0,128px)_minmax(0,1fr)] gap-x-[var(--ds-space-base)] gap-y-[var(--ds-space-hair)]">
                  {row.preset.merged.map((f) => (
                    <div key={f.field} className="contents">
                      <dt className={cn(dsText.meta, "truncate text-[color:var(--ds-fg-muted)]")}>{f.field}</dt>
                      <dd className={cn(dsText.meta, dsText.nums, "min-w-0 truncate text-[color:var(--ds-fg)]")}>{f.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}

const DIFF_TONE: Record<DemoRerunDiffEntry["kind"], { label: string; tone: "neutral" | "info" | "warning" | "success" }> = {
  input: { label: "input", tone: "neutral" },
  checkpoint: { label: "replayed", tone: "info" },
  correction: { label: "correction", tone: "warning" },
  proof: { label: "write proof", tone: "success" },
};

export function RunSelector({ row }: { row: DemoRow }) {
  const lineage = row.lineage;
  const [idx, setIdx] = useState((lineage?.attempts.length ?? 1) - 1);
  if (!lineage || lineage.attempts.length < 2) return null;

  const attempts = lineage.attempts;
  const attempt = attempts[Math.min(idx, attempts.length - 1)];
  const current = idx === attempts.length - 1;
  const duration = attemptDuration(attempt);

  return (
    <div className="flex flex-col overflow-hidden rounded-[var(--ds-radius-md)] border border-[color:var(--ds-border-subtle)] bg-[var(--ds-surface-2)]">
      <div className="flex flex-wrap items-center gap-[var(--ds-space-snug)] px-[var(--ds-space-base)] py-[var(--ds-space-snug)]">
        <History aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
        <SectionLabel className="shrink-0">Attempts</SectionLabel>
        <IconButton
          label="Previous attempt"
          size="sm"
          disabled={idx === 0}
          onClick={() => setIdx((i) => Math.max(i - 1, 0))}
          icon={<ChevronLeft aria-hidden className={dsIcon.sm} />}
        />
        <span className={cn(dsText.meta, dsText.nums, "shrink-0 text-[color:var(--ds-fg)]")}>
          #{attempt.n} of {attempts.length}
        </span>
        <IconButton
          label="Next attempt"
          size="sm"
          disabled={idx === attempts.length - 1}
          onClick={() => setIdx((i) => Math.min(i + 1, attempts.length - 1))}
          icon={<ChevronRight aria-hidden className={dsIcon.sm} />}
        />
        <StatusBadge status={attempt.status} />
        <span className={cn(dsText.meta, "min-w-0 flex-1 truncate text-[color:var(--ds-fg-muted)]")}>{attempt.summary}</span>
        {duration && (
          <span className={cn(dsText.meta, dsText.nums, "shrink-0 text-[color:var(--ds-fg-muted)]")}>{duration}</span>
        )}
        <span
          className={cn(
            dsText.meta,
            dsText.nums,
            "shrink-0",
            current ? "text-[color:var(--ds-fg-muted)]" : "text-[color:var(--ds-status-waiting-fg)]",
          )}
          title={current ? "This is the attempt on screen." : "You are looking at an EARLIER attempt — the row above is the current one."}
        >
          {attemptTrace(row, attempt)}
          {!current && " · older"}
        </span>
      </div>

      {current && lineage.diff.length > 0 && (
        <div className="flex flex-col gap-[var(--ds-space-tight)] border-t border-[color:var(--ds-border-subtle)] px-[var(--ds-space-base)] py-[var(--ds-space-snug)]">
          <SectionLabel>What changed since attempt #{attempts[attempts.length - 2].n}</SectionLabel>
          {lineage.diff.map((d) => {
            const tone = DIFF_TONE[d.kind];
            const same = d.prior === d.current;
            return (
              <div key={d.label} className="flex flex-wrap items-baseline gap-x-[var(--ds-space-base)] gap-y-[var(--ds-space-hair)]">
                <Badge tone={tone.tone} className="shrink-0">
                  {tone.label}
                </Badge>
                <span className={cn(dsText.meta, "w-28 shrink-0 truncate text-[color:var(--ds-fg-muted)]")}>{d.label}</span>
                <span
                  className={cn(dsText.meta, dsText.nums, "shrink-0 text-[color:var(--ds-fg-faint)] line-through")}
                >
                  {d.prior}
                </span>
                <ArrowRight aria-hidden className={cn(dsIcon.sm, "shrink-0 text-[color:var(--ds-fg-muted)]")} />
                <span
                  className={cn(
                    dsText.meta,
                    dsText.nums,
                    "shrink-0",
                    same ? "text-[color:var(--ds-fg-muted)]" : "text-[color:var(--ds-fg)]",
                  )}
                >
                  {d.current}
                </span>
                {d.note && (
                  <span className={cn(dsText.meta, "min-w-0 basis-full text-[color:var(--ds-fg-muted)]")}>{d.note}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface PendingRename {
  row: DemoRow;
  action: ActionDescriptorWire;
}

export function RenameRunDialog({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: PendingRename | null;
  onCancel: () => void;
  onConfirm: (pending: PendingRename, name: string) => void;
}) {
  return (
    <Dialog open={Boolean(pending)} onOpenChange={(open) => !open && onCancel()}>
      {pending && (
        <DialogContent size="sm" title={pending.row.displayName ? "Rename this run" : "Name this run"}>
          <RenameDialogBody pending={pending} onCancel={onCancel} onConfirm={onConfirm} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function RenameDialogBody({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: PendingRename;
  onCancel: () => void;
  onConfirm: (pending: PendingRename, name: string) => void;
}) {
  const row = pending.row;
  const [name, setName] = useState(row.displayName ?? "");
  const [ruleOpen, setRuleOpen] = useState(false);
  const trimmed = name.trim();

  return (
    <>
      <DialogBody className="flex flex-col gap-[var(--ds-space-snug)]">
        <Field
          label={
            <span className="flex items-center gap-[var(--ds-space-tight)]">
              Name
              <IconButton
                size="xs"
                label="What a name does"
                aria-expanded={ruleOpen}
                onClick={() => setRuleOpen((v) => !v)}
                icon={<Info aria-hidden className={dsIcon.sm} />}
              />
            </span>
          }
        >
          <Input
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && trimmed) onConfirm(pending, trimmed);
            }}
            placeholder={row.title || "Friday exception pack"}
          />
        </Field>
        {ruleOpen && (
          <Well>
            <BulletList
              items={[
                "It rides the queue row and the receipt.",
                "The subject, the trace id and the run number are untouched, so everything in history still matches.",
                "It is yours — nothing downstream reads it.",
              ]}
            />
          </Well>
        )}
      </DialogBody>

      <DialogFooter
        meta={
          <MetaLine
            tone="faint"
            items={[
              `subject ${row.title || "—"}`,
              row.trace,
              `#${row.run}`,
              row.elapsedSec !== undefined && fmtElapsed(row.elapsedSec),
            ]}
          />
        }
      >
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!trimmed} onClick={() => onConfirm(pending, trimmed)}>
          Save the name
        </Button>
      </DialogFooter>
    </>
  );
}

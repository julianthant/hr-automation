import { Check, Lock, RotateCw, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  verifyCheckLookupKind,
  type I9PreviewRecord,
  type VerifyCheck,
  type VerifyLookupKind,
  type VerifyPreviewRecord,
} from "./types";
import {
  deriveLookupInProgress,
  deriveLookupProgressLabel,
  type OcrRecordLookupTracker,
} from "./lookup-status";
import { MatchWarnings } from "./shared/MatchWarnings";

export interface VerifyRecordViewProps {
  record: VerifyPreviewRecord | I9PreviewRecord;
  onChange?: (next: VerifyPreviewRecord) => void;
  onRelookup?: (lookup: VerifyLookupKind) => void;
  relookupPending?: ReadonlySet<VerifyLookupKind>;
  lookupTracker?: OcrRecordLookupTracker;
}

function SourceBadge({ source }: { source: VerifyCheck["source"] }) {
  if (!source) return null;
  const label =
    source === "crm"
      ? "CRM"
      : source === "ucpath"
        ? "UCPath"
        : source === "i9"
          ? "I-9"
          : source === "roster"
            ? "Roster"
            : source === "paper"
              ? "Paper"
              : source;
  return (
    <span className="shrink-0 rounded border border-border bg-muted px-1 py-px font-mono text-[10px] uppercase text-muted-foreground">
      {label}
    </span>
  );
}

function RelookupButton({
  label,
  pending,
  onClick,
}: {
  label: string;
  pending: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      title={pending ? `Re-running ${label} lookup…` : `Re-run ${label} lookup`}
      aria-label={pending ? `Re-running ${label} lookup` : `Re-run ${label} lookup`}
      className={cn(
        "inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground outline-none transition-colors",
        "hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card",
        "disabled:cursor-wait disabled:opacity-60",
      )}
    >
      <RotateCw
        className={cn("h-3 w-3", pending && "animate-spin motion-reduce:animate-none")}
        aria-hidden
      />
    </button>
  );
}

function summarizeChecks(checks: VerifyCheck[]): string {
  const onPaper = checks.filter((c) => c.status === "present").length;
  const looked = checks.filter((c) => c.status === "found").length;
  const gaps = checks.filter((c) => c.status === "missing").length;
  return `${onPaper} on paper · ${looked} looked up · ${gaps} ${gaps === 1 ? "gap" : "gaps"}`;
}

function CheckRow({
  check,
  onRelookup,
  relookupPending,
  lookupTracker,
}: {
  check: VerifyCheck;
  onRelookup?: (lookup: VerifyLookupKind) => void;
  relookupPending?: ReadonlySet<VerifyLookupKind>;
  lookupTracker?: OcrRecordLookupTracker;
}) {
  const unavailable = check.status === "missing" && check.unavailable === true;

  const lookupKind = check.status === "missing" ? verifyCheckLookupKind(check.key) : null;
  const canRelookup = lookupKind !== null && onRelookup !== undefined;
  const pending = lookupKind !== null && (relookupPending?.has(lookupKind) ?? false);
  const lookupInProgress =
    check.status === "missing" &&
    !pending &&
    deriveLookupInProgress(lookupTracker, check.key);
  const lookupProgressLabel = deriveLookupProgressLabel(lookupTracker, check.key);
  const missingText = pending
    ? "Looking up…"
    : lookupInProgress
      ? `${lookupProgressLabel}…`
      : (check.missingLabel ?? "— not found");

  if (check.status === "found") {
    return (
      <div className="flex items-center gap-3 rounded-md border border-border bg-card px-3 py-2.5 shadow-sm ring-1 ring-border/60">
        <Search className="h-3.5 w-3.5 shrink-0 text-info" aria-label="Looked up" />
        <div className="min-w-0 flex-1">
          <span className="block font-mono text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {check.label}
          </span>
          <span className="mt-0.5 block truncate text-sm font-semibold text-foreground">
            {check.foundValue ?? "—"}
          </span>
        </div>
        <SourceBadge source={check.source} />
      </div>
    );
  }

  if (unavailable) {
    return (
      <div className="flex items-center gap-3 rounded-md border border-warning/35 bg-warning/[0.07] px-3 py-2.5 ring-1 ring-warning/20">
        <Lock className="h-3.5 w-3.5 shrink-0 text-warning" aria-label="Unable to access" />
        <div className="min-w-0 flex-1">
          <span className="block font-mono text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {check.label}
          </span>
          <span
            className="mt-0.5 block truncate text-sm font-medium text-warning"
            aria-live={pending || lookupInProgress ? "polite" : undefined}
          >
            {pending ? "Looking up…" : lookupInProgress ? `${lookupProgressLabel}…` : "Unable to access"}
          </span>
        </div>
        {canRelookup && (
          <RelookupButton label={check.label} pending={pending} onClick={() => onRelookup(lookupKind)} />
        )}
      </div>
    );
  }

  const presentValue = check.status === "present" ? check.paperValue : null;
  return (
    <div className="flex items-start gap-3 px-3 py-1.5">
      <div className="mt-px shrink-0">
        {check.status === "present" && (
          <Check className="h-3.5 w-3.5 text-success" aria-label="Present on paper" />
        )}
        {check.status === "missing" && (pending || lookupInProgress) ? (
          <Search className="h-3.5 w-3.5 text-info" aria-label="Lookup in progress" />
        ) : check.status === "missing" ? (
          <X className="h-3.5 w-3.5 text-destructive" aria-label="Not found" />
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <span className="block font-mono text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          {check.label}
        </span>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5">
          {check.status === "present" && presentValue ? (
            <>
              <span className="truncate text-sm text-foreground/75">{presentValue}</span>
              <span className="shrink-0 text-xs text-muted-foreground">(on paper)</span>
            </>
          ) : (
            <span
              className={cn(
                "text-sm",
                pending || lookupInProgress ? "text-info" : "text-muted-foreground",
              )}
              aria-live={pending || lookupInProgress ? "polite" : undefined}
            >
              {missingText}
            </span>
          )}
          {canRelookup && (
            <RelookupButton
              label={check.label}
              pending={pending}
              onClick={() => onRelookup(lookupKind)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function VerifyRecordView({ record, onRelookup, relookupPending, lookupTracker }: VerifyRecordViewProps) {
  const checks = record.checks ?? [];

  return (
    <div className="flex flex-col gap-3">
      <MatchWarnings
        matchState={record.matchState}
        warnings={record.warnings}
        matchConfidence={record.matchConfidence}
      />

      {checks.length === 0 ? (
        <p className="text-xs text-muted-foreground/60">No completeness checks available.</p>
      ) : (
        <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-secondary/30 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="font-mono text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              Completeness Report
            </p>
            <p className="font-mono text-[10.5px] tabular-nums text-muted-foreground/80">
              {summarizeChecks(checks)}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            {checks.map((check) => (
              <CheckRow
                key={check.key}
                check={check}
                onRelookup={onRelookup}
                relookupPending={relookupPending}
                lookupTracker={lookupTracker}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

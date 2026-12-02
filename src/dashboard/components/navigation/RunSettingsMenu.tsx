import { useState } from "react";
import { Settings2, Check } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { WorkerStepper } from "@/components/shared/WorkerStepper";
import {
  AUTO_WORKERS,
  FULL_PRESET_ID,
  workerChoiceLabel,
  type StepPreset,
  type WorkerChoice,
} from "@/lib/run-settings";

interface RunSettingsMenuProps {
  /** Currently selected Automation-workers choice (`"auto"` for the default). */
  workerChoice: WorkerChoice;
  onSelectWorker: (choice: WorkerChoice) => void;
  /** Workflow-declared run-mode presets (empty → the Run-mode section is hidden). */
  presets: StepPreset[];
  /** Selected preset id (`"full"` for the default). Ignored when `presets` is empty. */
  presetId: string;
  onSelectPreset: (presetId: string) => void;
  /**
   * When true, render a **Dry run** toggle (workflow's registry entry opts in
   * via `supportsDryRun`). Hidden otherwise.
   */
  supportsDryRun?: boolean;
  dryRunDescription?: string;
  /** Current dry-run toggle state (`true` = dry run, skip the irreversible write). */
  dryRun?: boolean;
  onToggleDryRun?: (next: boolean) => void;
  /** When true, render the workflow's independent CRM-check toggle. */
  supportsCrmCheck?: boolean;
  /** Current CRM-check state and the active mode's semantic default. */
  crmCheck?: boolean;
  crmCheckDefault?: boolean;
  onToggleCrmCheck?: (next: boolean) => void;
  /**
   * Workflow modes rendered as a radio section INSIDE the popover (registry
   * `modesPlacement: "run-settings"`, e.g. onboarding Hire type). Empty/omitted
   * → no section. The first mode is the default; any other selection flips the
   * gear's non-default indicator.
   */
  modes?: readonly RunSettingsMode[];
  /** Section heading for `modes` (e.g. "Hire type"). */
  modesLabel?: string;
  /** Selected mode key (ignored when `modes` is empty). */
  modeKey?: string;
  onSelectMode?: (key: string) => void;
  /** Workflow label for the trigger's tooltip. */
  workflowLabel: string;
}

/** Minimal mode shape the gear needs (the registry's `InputRunMode` satisfies it). */
export interface RunSettingsMode {
  key: string;
  label: string;
  note?: string;
}

/**
 * The input-run settings gear + popover. Consolidates two ephemeral run
 * settings into one control beside the Run button:
 *   - **Automation workers** (always shown) — how many browser workers to
 *     target for the run's downstream fan-out. See `src/lib/run-settings.ts`.
 *   - **Run mode** (shown only when the workflow declares presets) — the
 *     step-skip presets formerly owned by `StepPresetMenu`.
 *
 * Selection is per-page-load ephemeral; the parent (`InputRunPanel`) owns the
 * state. Any non-default choice (workers ≠ Auto OR preset ≠ Full) flips the
 * gear to a primary-accent style with a dot so the operator can't lose track.
 */
export function RunSettingsMenu({
  workerChoice,
  onSelectWorker,
  presets,
  presetId,
  onSelectPreset,
  supportsDryRun = false,
  dryRunDescription = "Run every step but skip the final submit.",
  dryRun = false,
  onToggleDryRun,
  supportsCrmCheck = false,
  crmCheck = false,
  crmCheckDefault = false,
  onToggleCrmCheck,
  modes = [],
  modesLabel = "Mode",
  modeKey,
  onSelectMode,
  workflowLabel,
}: RunSettingsMenuProps) {
  const [open, setOpen] = useState(false);
  const workersDefault = workerChoice === AUTO_WORKERS;
  const presetDefault = presetId === FULL_PRESET_ID;
  const dryRunDefault = !supportsDryRun || !dryRun;
  const crmDefault = !supportsCrmCheck || crmCheck === crmCheckDefault;
  const selectedMode = modes.length > 0 ? modes.find((m) => m.key === modeKey) ?? modes[0] : null;
  const modeDefault = modes.length === 0 || selectedMode?.key === modes[0]?.key;
  const isDefault = workersDefault && presetDefault && dryRunDefault && crmDefault && modeDefault;
  const selectedPreset = presetDefault ? null : presets.find((p) => p.id === presetId);

  const tooltip = [
    `Workers: ${workerChoiceLabel(workerChoice)}`,
    selectedMode ? `${modesLabel}: ${selectedMode.label}` : null,
    presets.length > 0 ? `Run mode: ${presetDefault ? "Full" : selectedPreset?.label ?? "(unknown)"}` : null,
    supportsDryRun ? `Dry run: ${dryRun ? "On" : "Off"}` : null,
    supportsCrmCheck ? `CRM check: ${crmCheck ? "On" : "Off"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Run settings for ${workflowLabel}`}
          title={tooltip}
          className={cn(
            "relative shrink-0 h-8 w-8 flex items-center justify-center rounded-lg transition-colors outline-none",
            "border focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card",
            "cursor-pointer",
            isDefault
              ? "bg-secondary border-border text-muted-foreground hover:text-foreground hover:border-foreground/30"
              : "bg-primary/10 border-primary text-primary hover:bg-primary/20",
          )}
        >
          <Settings2 aria-hidden className="w-3.5 h-3.5" />
          {!isDefault && (
            <span
              aria-hidden
              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-primary"
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-72 p-1.5">
        <div className="flex items-center justify-between gap-3 px-2 py-1.5">
          <span className="text-[13px] font-medium text-foreground">Workers</span>
          <WorkerStepper value={workerChoice} onChange={onSelectWorker} />
        </div>

        {modes.length > 0 && (
          <>
            <div className="my-1.5 border-t border-border/60" aria-hidden />
            <div className="px-2 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">
              {modesLabel}
            </div>
            <ul role="radiogroup" aria-label={modesLabel} className="flex flex-col gap-1.5 px-0.5">
              {modes.map((m) => (
                <RadioRow
                  key={m.key}
                  id={m.key}
                  label={m.label}
                  description={m.note ?? ""}
                  selected={m.key === selectedMode?.key}
                  onSelect={() => {
                    onSelectMode?.(m.key);
                    setOpen(false);
                  }}
                />
              ))}
            </ul>
          </>
        )}

        {supportsDryRun && (
          <>
            <div className="my-1.5 border-t border-border/60" aria-hidden />
            <div className="flex items-center justify-between gap-3 px-2 py-1.5">
              <span className="flex flex-col min-w-0">
                <span className="text-[13px] font-medium text-foreground">Dry run</span>
                <span className="text-[11px] text-muted-foreground leading-snug">
                  {dryRunDescription}
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={dryRun}
                aria-label="Dry run"
                onClick={() => onToggleDryRun?.(!dryRun)}
                className={cn(
                  "relative shrink-0 h-5 w-9 rounded-full border transition-colors outline-none cursor-pointer",
                  "focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                  dryRun ? "bg-primary border-primary" : "bg-secondary border-border",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all",
                    dryRun ? "left-4 bg-primary-foreground" : "left-0.5 bg-muted-foreground",
                  )}
                />
              </button>
            </div>
          </>
        )}

        {supportsCrmCheck && (
          <>
            <div className="my-1.5 border-t border-border/60" aria-hidden />
            <div className="flex items-center justify-between gap-3 px-2 py-1.5">
              <span className="flex flex-col min-w-0">
                <span className="text-[13px] font-medium text-foreground">CRM check</span>
                <span className="text-[11px] text-muted-foreground leading-snug">
                  Cross-check the person and source CRM dates.
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={crmCheck}
                aria-label="CRM check"
                onClick={() => onToggleCrmCheck?.(!crmCheck)}
                className={cn(
                  "relative shrink-0 h-5 w-9 rounded-full border transition-colors outline-none cursor-pointer",
                  "focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                  crmCheck ? "bg-primary border-primary" : "bg-secondary border-border",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all",
                    crmCheck ? "left-4 bg-primary-foreground" : "left-0.5 bg-muted-foreground",
                  )}
                />
              </button>
            </div>
          </>
        )}

        {presets.length > 0 && (
          <>
            <div className="my-1.5 border-t border-border/60" aria-hidden />
            <div className="px-2 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">
              Run mode
            </div>
            <ul role="radiogroup" aria-label="Run mode" className="flex flex-col gap-1.5 px-0.5">
              <RadioRow
                id={FULL_PRESET_ID}
                label="Full"
                description="All steps run."
                selected={presetDefault}
                onSelect={() => {
                  onSelectPreset(FULL_PRESET_ID);
                  setOpen(false);
                }}
              />
              {presets.map((p) => (
                <RadioRow
                  key={p.id}
                  id={p.id}
                  label={p.label}
                  description={p.description ?? `Skips: ${p.skipSteps.join(", ")}`}
                  selected={p.id === presetId}
                  onSelect={() => {
                    onSelectPreset(p.id);
                    setOpen(false);
                  }}
                />
              ))}
            </ul>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

interface RadioRowProps {
  id: string;
  label: string;
  description: string;
  selected: boolean;
  onSelect: () => void;
}

function RadioRow({ id, label, description, selected, onSelect }: RadioRowProps) {
  return (
    <li>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        data-choice-id={id}
        onClick={onSelect}
        className={cn(
          "w-full flex items-start gap-2 px-2 py-1.5 rounded-md text-left transition-colors outline-none cursor-pointer",
          "hover:bg-secondary focus-visible:bg-secondary",
          selected && "bg-primary/10",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "mt-0.5 shrink-0 w-4 h-4 flex items-center justify-center rounded-full border",
            selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-transparent",
          )}
        >
          {selected && <Check aria-hidden className="w-2.5 h-2.5" />}
        </span>
        <span className="flex flex-col min-w-0">
          <span className="text-[13px] font-medium text-foreground">{label}</span>
          <span className="text-[11px] text-muted-foreground leading-snug">{description}</span>
        </span>
      </button>
    </li>
  );
}

import type { BrowserMode } from "@hr-automation/contracts/run-launch";
import { cn } from "@/lib/utils";
import type { InputRunPresentation } from "@/lib/input-run-presentation";
import { RunList, Toggle } from "../run-modal/LaunchLayout";

interface RunSettingsProps {
  config?: InputRunPresentation;
  rerun: boolean;
  configurable: boolean;
  custom: boolean;
  setCustom: (value: boolean) => void;
  dryRun: boolean;
  setDryRun: (value: boolean) => void;
  browserMode: BrowserMode;
  setBrowserMode: (value: BrowserMode) => void;
  priority: boolean;
  setPriority: (value: boolean) => void;
}

export function RunSettingsMenu({ config, rerun, configurable, custom, setCustom, dryRun,
  setDryRun, browserMode, setBrowserMode, priority, setPriority }: RunSettingsProps) {
  return <RunList title="Options">
      {!rerun && <Toggle label="Customize steps" hint="Review the steps and available run modes." value={custom}
        change={setCustom} />}
      {!rerun && config?.supportsDryRun && <Toggle label="Dry run" hint={config.dryRunDescription ?? "Stop before final submission."}
        value={dryRun} change={setDryRun} />}
      {configurable && <Toggle label="Priority" hint="Runs before bulk batches." value={priority} change={setPriority} />}
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <span>Browser</span>
        {configurable ? <div role="group" aria-label="Browser mode" className="flex rounded-lg bg-muted p-0.5">
          {(["headed", "headless"] as const).map(mode => (
            <button type="button" key={mode} aria-pressed={browserMode === mode} onClick={() => setBrowserMode(mode)}
              className={cn("h-7 px-3 rounded-md cursor-pointer",
                browserMode === mode ? "bg-card shadow-sm font-medium" : "text-muted-foreground")}>
              {mode === "headed" ? "Visible" : "Hidden"}
            </button>
          ))}
        </div> : <span>{browserMode === "headed" ? "Visible" : "Hidden"}</span>}
      </div>
      <div className="flex justify-between px-4 py-3">Screenshots<span>Always on</span></div>
    </RunList>;
}

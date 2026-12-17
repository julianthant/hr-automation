import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { parseRunResponse, type BrowserMode, type RunDraft, type RunResults, type RunTarget } from "@hr-automation/contracts/run-launch";
import { isDashboardUploadRunWorkflow } from "@hr-automation/domain/dashboard-run-surfaces";
import { getInputRunPresentation } from "@/lib/input-run-presentation";
import { getInputRunConfig, parseRunEntries } from "@hr-automation/contracts/input-run-registry";
import { autoLabel, useWorkflow } from "@/lib/workflows-context";
import { cn } from "@/lib/utils";
import { formatStepName } from "../shared/types";
import { InputRunPanel } from "../navigation/InputRunPanel";
import { RunSettingsMenu } from "../navigation/RunSettingsMenu";
import { SetupLink } from "../settings/WorkspaceField";
import { RunModal } from "./RunModal";
import type { LaunchRequest } from "./run-launch-context";
import { LaunchLayout, RunList, Toggle, type LaunchLayoutProps } from "./LaunchLayout";

class RunRejected extends Error {}

async function post<K extends keyof RunResults>(path: K, payload: unknown, signal?: AbortSignal): Promise<RunResults[K]> {
  const response = await fetch("/api/runs/" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal,
  });
  const body = parseRunResponse(path, await response.json());
  if (response.status === 400 && !body.ok) throw new RunRejected(body.error);
  if (!response.ok || !body.ok) throw new Error("Could not verify the server response.");
  return body.result;
}

function useCheck<K extends "source" | "plan">(path: K, payload: unknown) {
  const [retry, setRetry] = useState(0);
  const key = useMemo(() => payload ? { path, payload, retry } : null, [path, payload, retry]);
  const [result, setResult] = useState<{ key: typeof key; data?: RunResults[K]; error?: string }>();
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    void post(path, key.payload, signal).then(data => {
      if (!signal.aborted) setResult({ key, data });
    }).catch((err: Error) => {
      if (!signal.aborted) setResult({ key, error: err.message });
    });
    return () => controller.abort();
  }, [path, key]);
  return { ...(result?.key === key ? result : {}), recheck: () => setRetry(n => n + 1) };
}

export function useRunLaunchController(onStarted: (workflow: string) => void) {
  const [request, setRequest] = useState<LaunchRequest>();
  const trigger = useRef<HTMLElement | null>(null);
  const open = useCallback((next: LaunchRequest) => {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRequest(next);
  }, []);
  const dialog = request && <Launcher key={request.workflow} request={request} layout={{
      workflow: request.workflow, sourceLabel: request.source?.id,
      close: () => setRequest(undefined), returnFocus: trigger.current,
      pick: workflow => setRequest({ workflow }),
      onStarted: () => { setRequest(undefined); onStarted(request.workflow); },
    }} />;
  return { open, dialog };
}

function Launcher({ request, layout }: { request: LaunchRequest; layout: LaunchLayoutProps }) {
  const { source, workflow } = request;
  const [pdf, setPdf] = useState(!getInputRunConfig(workflow));
  const method = !source && isDashboardUploadRunWorkflow(workflow) && getInputRunConfig(workflow) ?
    <Choice label="Input method" value={pdf ? "pdf" : "typed"} options={[
      { key: "typed", label: "Employee IDs" }, { key: "pdf", label: "PDF" },
    ]} change={value => setPdf(value === "pdf")} /> : null;
  if (pdf && !source) return <RunModal open workflow={workflow} onOpenChange={open => { if (!open) layout.close(); }}
    launch={layout} method={method} />;
  return <ConfigureRun layout={layout} target={source} method={method} />;
}

function Choice({ label, value, options, change }: {
  label: string; value: string; options: readonly { key: string; label: string }[]; change: (key: string) => void;
}) {
  return <div className="flex items-center justify-between gap-2 flex-wrap">
    <span>{label}</span>
    <div role="group" aria-label={label} className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5">
      {options.map(option => <button key={option.key} type="button" aria-pressed={value === option.key}
        onClick={() => change(option.key)} className={cn("h-7 px-3 rounded-md cursor-pointer",
          value === option.key ? "bg-card shadow-sm font-medium" : "text-muted-foreground")}>{option.label}</button>)}
    </div>
  </div>;
}

function Notice({ message, retry, close }: { message: string; retry?: () => void; close?: () => void }) {
  return <div role="alert" className="flex items-center gap-2 text-destructive">
    <AlertCircle aria-hidden className="size-4 shrink-0" />{message}
    <SetupLink message={message} close={close} />
    {retry && <button type="button" className="underline cursor-pointer" onClick={retry}>Retry</button>}
  </div>;
}

function ConfigureRun({ layout, target, method }: { layout: LaunchLayoutProps; target?: RunTarget; method: ReactNode }) {
  const { workflow } = layout;
  const definition = useWorkflow(workflow);
  const config = getInputRunPresentation(workflow);
  const earlier = useCheck("source", target);
  const source = earlier.data;
  const [index, go] = useState(0);
  const [text, setText] = useState("");
  const [mode, setMode] = useState(config?.modes?.[0]);
  const [crmCheck, setCrmCheck] = useState(mode?.crmCheckDefault ?? false);
  const [dryRun, setDryRun] = useState(false);
  const [priority, setPriority] = useState(false);
  const [modeOverride, setBrowserMode] = useState<BrowserMode>();
  const browserMode = modeOverride ?? source?.browserMode ?? "headed";
  const [custom, setCustom] = useState(false);
  const [selection, select] = useState<string>();
  const [confirmed, confirm] = useState<string>();
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const [problem, setProblem] = useState<{ token: string; message: string; rejected: boolean }>();
  const stages = target ? ["Steps", "Start"] : custom ? ["Input", "Start", "Steps"] : ["Input", "Start"];
  const stage = stages[index];
  const last = index === stages.length - 1;
  const preset = selection ?? source?.preset ?? "full";
  const presets = definition?.presets ?? [];
  const active = presets.find(p => p.id === preset);
  const preview = useMemo(() => {
    if (target) return null;
    try { return parseRunEntries(workflow, text, mode?.key); }
    catch (err) { return { error: err instanceof Error ? err.message : String(err) }; }
  }, [text, workflow, mode, target]);
  const entries = preview && "entries" in preview ? preview.entries : [];
  const draft = useMemo<RunDraft | undefined>(() => target
    ? source && { kind: "rerun", source: target, version: source.version, preset, priority, browserMode }
    : { kind: "new", workflow, text, mode: mode?.key, dryRun, priority, preset, browserMode,
        ...(config?.supportsCrmCheck ? { crmCheck } : {}) },
    [target, source, preset, priority, browserMode, workflow, text, mode, dryRun, config, crmCheck]);
  const checks = useCheck("plan", last ? draft : null);
  const plan = checks.data;
  const steps = definition?.steps ?? [];
  const auth = steps.filter(key => key.startsWith("auth:"));
  const actions = steps.filter(key => !key.startsWith("auth:"));
  const selectedOmissions = active?.skipSteps ?? [];
  const mismatch = plan && (!target || source?.configurable)
    && (plan.omitted.length !== selectedOmissions.length || plan.omitted.some(key => !selectedOmissions.includes(key)));
  const count = plan?.count ?? (target ? 1 : entries.length);
  const runs = count === 1 ? "1 run" : `${count} runs`;
  const acknowledged = !!plan && confirmed === plan.token;
  const disabled = (problem?.rejected === true && problem.token === plan?.token) || (!!target && !source) || (!target && !entries.length) ||
    (last && (!plan || !!mismatch || (plan.confirmRepeat && !acknowledged)));
  async function submit() {
    if (!plan || !draft || disabled || lock.current) return;
    lock.current = true;
    setSending(true);
    setProblem(undefined);
    try {
      const receipt = await post("start", { token: plan.token, draft, acknowledged });
      if (receipt.accepted !== true) throw new Error("The server did not confirm the run.");
      layout.onStarted();
    } catch (err) {
      setProblem({ token: plan.token, rejected: err instanceof RunRejected, message: err instanceof Error ? err.message : String(err) });
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  return <LaunchLayout layout={layout} stages={stages} index={index} busy={sending} disabled={disabled}
    go={next => { go(next); setProblem(undefined); }} submit={submit}
    label={target ? "Rerun" : count > 1 ? `Start ${runs}` : "Start run"}
    hint={[definition?.label, runs, priority && "Priority", (source?.dryRun || dryRun) && "Dry run"].filter(Boolean).join(" · ")}>
    {stage === "Input" && <section aria-label="Input" className="space-y-5">
      {method}
      {mode && config?.modes && <div className="space-y-3">
        <Choice label={config.modesLabel ?? "Lookup mode"} options={config.modes} value={mode.key} change={key => {
          const next = config.modes?.find(m => m.key === key);
          if (next === mode) return;
          if (!config.sharedModeInput) setText("");
          setMode(next);
          setCrmCheck(next?.crmCheckDefault ?? false);
        }} />
        {mode.note && <p className="text-xs text-muted-foreground">{mode.note}</p>}
      </div>}
      {config?.supportsCrmCheck && <div className="border border-border rounded-xl"><Toggle label="CRM check" value={crmCheck} change={setCrmCheck} /></div>}
      {preview && <InputRunPanel text={text} setText={setText} placeholder={mode?.placeholder ?? config?.placeholder}
        masked={mode?.key === "match"} preview={preview} />}
    </section>}
    {target && !source && (earlier.error ? <Notice message={earlier.error} retry={earlier.recheck} /> : <p role="status">Loading source…</p>)}
    {stage === "Steps" && (!target || source) && <>
      {source && <RunList title="Earlier run" aside={autoLabel(source.status)}>
        <div className="flex flex-wrap gap-x-5 gap-y-2 px-4 py-3">
          {source.values.map(item => <span key={item.label}><span className="text-muted-foreground">{item.label} </span>{item.value}</span>)}
          {source.dryRun && <span>Dry run</span>}
        </div>
      </RunList>}
      {presets.length > 0 && (!target || source?.configurable) && <div className="space-y-2">
        <label className="flex items-center justify-between gap-3">Run mode
          <select className="rounded-lg border border-border bg-background px-2 py-1" value={preset} onChange={e => select(e.target.value)}>
            <option value="full">Full</option>{presets.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        {active?.description && <p className="text-muted-foreground text-xs">{active.description}</p>}
      </div>}
      <RunList title="Steps" aside={`${steps.length - (active?.skipSteps.length ?? 0)} of ${steps.length} steps`}>
        {auth.length > 0 && <div className="flex items-center gap-4 px-4 py-2">
          <span className="flex-1">Sign in <span className="text-muted-foreground">{auth.map(key => formatStepName(key.slice(5))).join(", ")}</span></span>
          {source && <span className="text-xs text-muted-foreground">{auth.some(key => source.outcomes[key] === "Failed") ? "Failed" : ""}</span>}
          <span>Required</span>
        </div>}
        {actions.map(key => <div key={key} className="flex items-center gap-4 px-4 py-2">
          <span className="flex-1">{formatStepName(key)}</span>
          {source && <span className={cn("text-xs", source.outcomes[key] === "Failed" ? "text-destructive" : "text-muted-foreground")}>
            {source.outcomes[key] ?? "Not recorded"}</span>}
          <span>{active?.skipSteps.includes(key) ? "Omitted" : presets.some(p => p.skipSteps.includes(key)) ? "Included" : "Required"}</span>
        </div>)}
      </RunList>
    </>}
    {stage === "Start" && <RunSettingsMenu config={config} rerun={!!target} configurable={!target || !!source?.configurable}
      custom={custom} setCustom={next => { setCustom(next); select(undefined); }} dryRun={dryRun}
      browserMode={browserMode} setBrowserMode={setBrowserMode}
      setDryRun={setDryRun} priority={priority} setPriority={setPriority} />}
    {last && <>
      {plan?.confirmRepeat && <label className="flex items-start gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3">
        <input type="checkbox" className="mt-0.5" checked={acknowledged} onChange={e => confirm(e.target.checked ? plan.token : undefined)} />
        I checked the earlier run for completed transactions. Running it again may create duplicates.
      </label>}
      <RunList title="Checks">
        <div className="px-4 py-3" aria-live="polite">
          {checks.error ? <Notice close={layout.close} message={checks.error} retry={checks.recheck} /> :
            mismatch ? <Notice message="The server and dialog disagree on omitted steps. Reload before starting." /> :
            plan ? <div className="flex items-center gap-2"><CheckCircle2 aria-hidden className="size-4 text-success" />Ready to start
              <span className="sr-only">All checks passed</span><span className="ml-auto">{runs}</span></div>
              : <div className="flex items-center gap-2"><Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />Checking…</div>}
        </div>
      </RunList>
      {problem && problem.token === plan?.token && <Notice close={layout.close} message={problem.message}
        retry={problem.rejected ? checks.recheck : () => void submit()} />}
    </>}
  </LaunchLayout>;
}

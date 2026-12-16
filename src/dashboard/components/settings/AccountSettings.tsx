import { toast } from "@/lib/notify";
import { useEffect, useState } from "react";
import { CircleCheck, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Card, SectionHead, ToggleField } from "./SettingsField";
import { FIELDS } from "./settings-forms";

type Status = { username: string; configured: boolean; source: "windows" | "environment" | "none"; autofill: boolean };
async function accountRequest(action: string, account?: {username: string; password: string; autofill: boolean}) {
  const response = await fetch("/api/account", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({action, account}), cache: "no-store", redirect: "error",
  });
  if (!response.ok) throw new Error("Account update unavailable");
  return await response.json() as Status;
}

export function AccountSettings() {
  const [status, setStatus] = useState<Status>();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [autofill, setAutofill] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function apply(next: Status) {
    setStatus(next);
    setUsername(next.username);
    setAutofill(next.autofill);
    setVisible(false);
    setPassword("");
  }
  useEffect(() => {
    let active = true;
    void accountRequest("status").then(next => { if (active) apply(next); })
      .catch(() => { if (active) setError("Open the updated Windows app to manage this account."); });
    return () => { active = false; };
  }, []);
  async function update(action: "save" | "remove") {
    if (action === "remove" && !window.confirm("Remove the Windows account settings? Existing environment credentials may apply again.")) return;
    const name = username.trim();
    if (action === "save" && ((name !== status?.username && (!password || !name)) || (password && !name))) {
      setError("Enter both username and password to change accounts.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      apply(await accountRequest(action, action === "save" ? { username: name, password, autofill } : undefined));
      toast.success(action === "save" ? "Account saved" : "Saved account removed");
    } catch {
      setError("Could not update the account. Check Windows Credential Manager and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-compact-page">
      <SectionHead title="Account" subtitle="Changes apply at the next UCPath sign-in. Existing sessions stay signed in." />
      <fieldset className="account-fields" disabled={busy || !status}>
      <Card title="UCPath" subtitle={status ? status.source === "windows" ? "Saved in Windows Credential Manager" :
        status.configured ? "Using environment credentials" : "No credentials saved" : "Windows account settings"}>
        <ToggleField {...FIELDS.account.autofill}
          hint="Fill in your username and password when a workflow opens UCPath."
          checked={autofill} onChange={setAutofill} />
        <div className="ds-body-row">
          <label className="ds-field-label" htmlFor={FIELDS.account.username.id}>Username</label>
          <input className="settings-input" id={FIELDS.account.username.id}
            autoComplete="off" spellCheck={false} autoCapitalize="none"
            placeholder="UCPath username" value={username}
            onChange={event => setUsername(event.target.value)} />
        </div>
        <div className="ds-body-row">
          <label className="ds-field-label" htmlFor={FIELDS.account.password.id}>Password</label>
          <div className="relative">
            <input className="settings-input account-password" id={FIELDS.account.password.id}
              type={visible ? "text" : "password"} autoComplete="new-password" spellCheck={false}
              placeholder={status?.source === "windows" ? "Unchanged" : "Enter password"} value={password}
              onChange={event => setPassword(event.target.value)} />
            <button type="button" className="settings-icon-button account-reveal"
              aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
            </button>
          </div>
        </div>
        <div className="ds-switch-row">
          <span className="ds-field-description">{status?.source === "windows" ? "Leave the password blank to keep it." : "Saved on this PC."}</span>
          <div className="flex gap-2">
          {status?.source === "windows" && <button type="button" className="settings-action" onClick={() => void update("remove")}>Remove account</button>}
          <button type="button" className="settings-action settings-action-primary" onClick={() => void update("save")}>
            {busy ? "Saving…" : "Save account"}
          </button>
          </div>
        </div>
      </Card>
      </fieldset>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <DuoSetupPreview />
    </div>
  );
}

function DuoSetupPreview() {
  const [stage, setStage] = useState<"initial" | "review" | "complete">("initial");
  const complete = stage === "complete";
  return (
    <Card title="Duo">
      <div className="ds-switch-row">
        <div className="ds-field-copy" aria-live="polite">
          <div className="account-duo-title">
            {complete ? <CircleCheck size={16} aria-hidden /> : <ShieldCheck size={16} aria-hidden />}
            {complete ? "Setup preview complete" : "Duo automation"}
          </div>
          <p className="ds-field-description">
            {complete ? "No account or device was connected." :
              stage === "review" ? "In the connected app, you’ll confirm your identity with Duo. This preview won’t send a request." :
              "Preview how to connect Duo for workflow sign-ins."}
          </p>
        </div>
        {stage === "review" ? (
          <div className="flex shrink-0 gap-2">
            <button type="button" className="settings-action" onClick={() => setStage("initial")}>Cancel</button>
            <button type="button" className="settings-action settings-action-primary"
              onClick={() => setStage("complete")}>Finish preview</button>
          </div>
        ) : (
          <button type="button" id={FIELDS.account.duo.id} className="settings-action"
            onClick={() => setStage(complete ? "initial" : "review")}>
            {complete ? "Reset preview" : "Set up Duo"}
          </button>
        )}
      </div>
    </Card>
  );
}

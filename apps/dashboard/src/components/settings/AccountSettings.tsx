import { toast } from "@/lib/notify";
import { useState } from "react";
import { useRead } from "../hooks/read-resource.js";
import { Eye, EyeOff } from "lucide-react";
import { DuoSetup } from "./DuoSetup";
import { Card, SectionHead, ToggleField } from "./SettingsField";
import { FIELDS } from "./settings-forms";

type Status = { username: string; configured: boolean; source: "windows" | "environment" | "none"; autofill: boolean };
async function accountRequest(action: string, account?: {username: string; password: string; autofill: boolean}, signal?: AbortSignal) {
  const response = await fetch("/api/account", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({action, account}), cache: "no-store", redirect: "error", signal,
  });
  if (!response.ok) throw new Error("Account update unavailable");
  const { username, configured, source, autofill } = await response.json() as Status;
  if (typeof username !== "string" || typeof configured !== "boolean" || typeof autofill !== "boolean" ||
    !["windows", "environment", "none"].includes(source)) throw new Error("Account status unavailable");
  return { username, configured, source, autofill };
}

export function readAccountStatus(action: "status", signal: AbortSignal) {
  return accountRequest(action, undefined, signal);
}

function AccountHint({ status, unavailable }: { status?: Status; unavailable: boolean }) {
  if (unavailable) return <span role="alert">Account unavailable. Open the updated Windows app to manage this account.</span>;
  if (!status) return <span role="status">Reading account settings…</span>;
  return status.source === "windows" ? "Leave the password blank to keep it." : "Saving stores credentials on this PC.";
}

export function AccountSettings() {
  const { data: status, error: unavailable, replace } = useRead("status", readAccountStatus);
  const [draftName, setUsername] = useState<string>();
  const username = draftName ?? status?.username ?? "";
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [draftAutofill, setAutofill] = useState<boolean>();
  const autofill = draftAutofill ?? status?.autofill ?? true;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function apply(next: Status) {
    replace(next);
    setUsername(undefined);
    setAutofill(undefined);
    setVisible(false);
    setPassword("");
  }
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
          <span className="ds-field-description"><AccountHint status={status} unavailable={Boolean(unavailable)} /></span>
          <div className="flex flex-wrap gap-2">
          {status?.source === "windows" && <button type="button" className="settings-action" onClick={() => void update("remove")}>Remove account</button>}
          <button type="button" className="settings-action settings-action-primary" onClick={() => void update("save")}>
            {busy ? "Saving…" : "Save account"}
          </button>
          </div>
        </div>
      </Card>
      </fieldset>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <DuoSetup />
    </div>
  );
}

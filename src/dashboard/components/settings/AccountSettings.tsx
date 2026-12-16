import { useState } from "react";
import { CircleCheck, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Card, SectionHead, ToggleField } from "./SettingsField";
import { FIELDS } from "./settings-forms";

// Preview only. Keep account input out of the persisted operator settings draft.
// Switching sections or closing the dialog unmounts this entire component.
export function AccountSettings() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [autofill, setAutofill] = useState(true);

  return (
    <div className="settings-compact-page">
      <SectionHead title="Account"
        subtitle="Preview only. Use sample details. Nothing here is saved or sent, and leaving Account clears your entries." />
      <Card title="UCPath">
        <ToggleField {...FIELDS.account.autofill}
          hint="Fill in your username and password when a workflow opens UCPath."
          checked={autofill} onChange={setAutofill} />
        <div className="ds-body-row">
          <label className="ds-field-label" htmlFor={FIELDS.account.username.id}>Username</label>
          <input className="settings-input" id={FIELDS.account.username.id}
            autoComplete="off" spellCheck={false} autoCapitalize="none"
            placeholder="Sample username" value={username}
            onChange={event => setUsername(event.target.value)} />
        </div>
        <div className="ds-body-row">
          <label className="ds-field-label" htmlFor={FIELDS.account.password.id}>Password</label>
          <div className="relative">
            <input className="settings-input account-password" id={FIELDS.account.password.id}
              type={visible ? "text" : "password"} autoComplete="new-password" spellCheck={false}
              placeholder="Sample password" value={password}
              onChange={event => setPassword(event.target.value)} />
            <button type="button" className="settings-icon-button account-reveal"
              aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
            </button>
          </div>
        </div>
      </Card>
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

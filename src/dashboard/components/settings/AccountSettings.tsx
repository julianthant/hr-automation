import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { DuoSetup } from "./DuoSetup";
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
      <DuoSetup />
    </div>
  );
}

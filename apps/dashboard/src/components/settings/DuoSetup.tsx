import { useSyncExternalStore } from "react";
import { ShieldCheck } from "lucide-react";
import { Card } from "./SettingsField";
import { FIELDS } from "./settings-forms";
import { createDuoHistory } from "./duo-history.js";

const history = createDuoHistory();

export function DuoSetup() {
  const { lastCheck, failed } = useSyncExternalStore(history.subscribe, history.snapshot, history.snapshot);
  return (
    <Card title="Duo">
      <div className="ds-switch-row">
        <div className="ds-field-copy">
          <div className="account-duo-title"><ShieldCheck size={16} aria-hidden />Two-step login</div>
          <p className="ds-field-description">Register or manage devices in UC San Diego’s Duo portal. Approve sign-ins on your device.</p>
          <p className="ds-field-description" role="status">{failed ? "Sign-in history unavailable." :
            lastCheck ? "Last UCPath Duo step completed on this laptop · " + new Date(lastCheck).toLocaleString() :
              lastCheck === null ? "No completed Duo step recorded on this laptop." : "Checking sign-in history…"}</p>
        </div>
        <a id={FIELDS.account.duo.id} className="settings-action shrink-0" target="_blank"
          rel="noopener noreferrer" href="https://duo.ucsd.edu/">{lastCheck ? "Manage Duo" : "Set up Duo"}</a>
      </div>
    </Card>
  );
}

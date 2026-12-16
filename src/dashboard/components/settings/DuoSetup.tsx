import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Card } from "./SettingsField";
import { FIELDS } from "./settings-forms";

export function DuoSetup() {
  const [lastCheck, setLastCheck] = useState<number | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const response = await fetch("/api/settings", { cache: "no-store" });
        if (!response.ok) throw new Error("Status unavailable");
        const body = await response.json() as { duoLastCheck?: number | null };
        if (active) {
          setLastCheck(body.duoLastCheck ?? null);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, []);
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

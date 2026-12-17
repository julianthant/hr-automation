import type { JSX } from "react";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useSettingsContext } from "@/components/hooks/useSettings";
import { Dialog, DialogContent, DialogDescription } from "@/components/ui/dialog";
import {
  notificationsSupported,
  notificationPermission,
  requestNotificationPermission,
  type NotifySettings,
} from "@/lib/desktop-notifications";
import { toast } from "@/lib/notify";
import {
  DEFAULT_OPERATOR_SETTINGS,
  cloneOperatorSettings,
  type OperatorSettings,
} from "@hr-automation/domain/settings/types";
import { useConfirm } from "@/components/shared/useConfirm";
import { Card, InputField, SectionHead, ToggleField } from "./SettingsField.js";
import { SettingsNav, type SectionId } from "./SettingsNav.js";
import { FIELDS, settingsOverride } from "./settings-forms.js";
import { ShortcutList } from "@/components/shared/ShortcutList";
import { KEYBOARD_SHORTCUTS } from "@hr-automation/domain/settings/reference";
import { refreshRosters } from "../hooks/useRosters";
import { WorkspaceField } from "./WorkspaceField";
import type { Selection } from "@/lib/workspace";
import { AccountSettings } from "./AccountSettings";
import "./settings.css";

export interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Desktop-notification prefs (localStorage-backed, owned by App). */
  notifySettings: NotifySettings;
  onNotifySettingsChange: (s: NotifySettings) => void;
}

function focusSetting(event: Event, target?: string) {
  const field = target && document.getElementById(target);
  if (!field) return;
  event.preventDefault();
  field.focus();
}

function ConfigurationFaultPanel({
  error, backupAvailable, saving, actionError, onRecover, onReset,
}: {
  error: string;
  backupAvailable: boolean;
  saving: boolean;
  actionError: string | null;
  onRecover: () => void;
  onReset: () => void;
}): JSX.Element {
  return (
    <section role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-5">
      <div className="flex items-start gap-3">
        <AlertTriangle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">Settings could not be read</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Restore a backup or reset settings before starting workflows or changing the queue.
          </p>
          <p className="mt-3 break-words rounded-md border border-border bg-background/70 p-3 font-mono text-xs text-foreground">
            {error}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {backupAvailable ? (
              <button
                type="button"
                disabled={saving}
                onClick={onRecover}
                className="rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                Restore last valid backup
              </button>
            ) : null}
            <button
              type="button"
              disabled={saving}
              onClick={onReset}
              className="rounded-md border border-destructive/40 bg-background px-3.5 py-2 text-sm font-medium text-destructive outline-none hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              Reset to defaults
            </button>
          </div>
          {actionError ? (
            <p className="mt-3 text-xs text-destructive" aria-live="polite">{actionError}</p>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function NotificationsSection({
  notifySettings,
  onNotifySettingsChange,
}: {
  notifySettings: NotifySettings;
  onNotifySettingsChange: (s: NotifySettings) => void;
}): JSX.Element {
  const supported = notificationsSupported();
  const [permission, setPermission] = useState<NotificationPermission>(notificationPermission());
  const granted = permission === "granted";
  const denied = permission === "denied";

  const [requesting, setRequesting] = useState(false);
  async function enable() {
    setRequesting(true);
    try {
      setPermission(await requestNotificationPermission());
    } finally {
      setRequesting(false);
    }
  }

  return (
    <>
      {!supported ? (
        <p>This browser doesn&apos;t support notifications.</p>
      ) : (
        <Card title="Notifications" subtitle="Save changes to update desktop alerts while the dashboard is in the background.">
          {!granted && (
            <div className="ds-switch-row">
              <span>Browser permission</span>
              <button type="button" onClick={() => void enable()} disabled={denied || requesting}
                className="settings-action">
                {denied ? "Blocked in browser settings" : "Enable notifications"}
              </button>
            </div>
          )}
          <ToggleField
            {...FIELDS.general.failure}
            hint="Show an alert when a workflow stops with an error."
            checked={notifySettings.failure}
            onChange={(v) => onNotifySettingsChange({ ...notifySettings, failure: v })}
          />
          <ToggleField
            {...FIELDS.general.awaitingReview}
            hint="Show an alert when a document is ready to review."
            checked={notifySettings.awaitingReview}
            onChange={(v) => onNotifySettingsChange({ ...notifySettings, awaitingReview: v })}
          />
        </Card>
      )}
    </>
  );
}

// A full-page takeover keeps Radix's focus trap and Escape behavior. The draft
// stays mounted across visits, including when switching sections or closing.
export function SettingsDialog({
  open, onOpenChange, notifySettings, onNotifySettingsChange,
}: SettingsDialogProps): JSX.Element {
  const { state, visit, setVisit } = useSettingsContext();
  const { settings, loading, saving, error, configuration, save, reset, recover, reload } = state;
  const { confirm, confirmDialog } = useConfirm();

  const [selection, select] = useState<Selection>();
  const activeSection = visit.id;
  const scrollPositions = useRef(new Map<SectionId, number>());
  const content = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<OperatorSettings>(DEFAULT_OPERATOR_SETTINGS);
  const [saveStatus, setSaveStatus] = useState("");

  useEffect(() => {
    if (settings) setDraft(cloneOperatorSettings(settings));
  }, [settings]);

  useEffect(() => {
    if (settings && configuration?.state === "valid" && configuration.override.notifications) {
      onNotifySettingsChange(settings.notifications);
    }
  }, [settings, configuration, onNotifySettingsChange]);

  const [alerts, setAlerts] = useState(notifySettings);
  useEffect(() => { setAlerts(notifySettings); }, [notifySettings]);
  const isDirty = Boolean(settings && (
    selection || alerts.failure !== notifySettings.failure || alerts.awaitingReview !== notifySettings.awaitingReview ||
    settings.operator.timekeeperName !== draft.operator.timekeeperName ||
    settings.annualDates.jobEndDate !== draft.annualDates.jobEndDate
  ));

  function patch<G extends keyof OperatorSettings, K extends keyof OperatorSettings[G]>(
    group: G, key: K, value: OperatorSettings[G][K],
  ) {
    setSaveStatus("");
    setDraft(prev => ({ ...prev, [group]: { ...prev[group], [key]: value } }));
  }

  useEffect(() => {
    const panel = content.current;
    if (!open || !panel || loading) return;
    const field = visit.target ? document.getElementById(visit.target) : null;
    if (field && panel.contains(field)) {
      field.scrollIntoView({ block: "center" });
      field.focus({ preventScroll: true });
    } else {
      panel.scrollTop = scrollPositions.current.get(visit.id) ?? 0;
    }
  }, [open, loading, visit]);

  const handleSave = async () => {
    if (!settings) return;
    const previous = configuration?.state === "valid" ? configuration.override : {};
    const override = settingsOverride(draft, settings, previous);
    // Persist explicit alert preferences, including a switch back to defaults.
    override.notifications = alerts;
    if (selection) override.paths = { ...override.paths, workspaceDir: selection.path };
    const ok = await save(override, selection?.proof);
    select(undefined);
    if (ok) {
      if (selection) refreshRosters();
      toast.success("Settings saved");
      setSaveStatus("Settings saved");
    } else {
      toast.error("Save failed");
      setSaveStatus("Save failed");
    }
  };

  const handleReset = async () => {
    const ok = await confirm({
      title: "Reset all settings to defaults?",
      description:
        "This removes every customization and restores factory defaults. This cannot be undone.",
      tone: "destructive",
      confirmLabel: "Reset to defaults",
      cancelLabel: "Keep current",
    });
    if (!ok) return;
    const success = await reset();
    if (success) {
      onNotifySettingsChange(DEFAULT_OPERATOR_SETTINGS.notifications);
      toast.success("Settings reset to defaults");
      setSaveStatus("Reset to defaults");
    } else {
      toast.error("Reset failed");
      setSaveStatus("Reset failed");
    }
  };

  const handleRecover = async () => {
    const success = await recover();
    toast[success ? "success" : "error"](success ? "Settings backup restored" : "Recovery failed");
    setSaveStatus(success ? "Backup restored" : "Recovery failed");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent hideClose onOpenAutoFocus={event => focusSetting(event, visit.target)} className="settings-takeover max-w-none overflow-hidden p-0 data-[state=open]:animate-none data-[state=closed]:animate-none">
        <DialogDescription className="sr-only">
          General preferences, account and keyboard shortcuts.
        </DialogDescription>
        <SettingsNav
          activeId={activeSection}
          target={visit.target}
          isDirty={id => id === "general" && isDirty}
          openSection={(id, target) => setVisit({ id, target })}
        />
        <div className="settings-content" ref={content}
          onScroll={event => scrollPositions.current.set(activeSection, event.currentTarget.scrollTop)}>
          <div className="settings-tab-body">
            {activeSection === "account" ? (
              <AccountSettings />
            ) : loading ? (
              <div className="flex justify-center py-12" role="status">
                <Loader2 aria-hidden className="size-5 text-muted-foreground motion-safe:animate-spin" />
                <span className="sr-only">Reading settings…</span>
              </div>
            ) : configuration?.state === "fault" ? (
              <ConfigurationFaultPanel
                error={configuration.error}
                backupAvailable={configuration.backupAvailable}
                saving={saving}
                actionError={error}
                onRecover={() => void handleRecover()}
                onReset={() => void handleReset()}
              />
            ) : !settings ? (
              <div role="alert" className="flex flex-wrap items-center gap-3">
                <span className="text-destructive">{error ?? "Settings unavailable"}</span>
                <button type="button" className="settings-action" onClick={reload}>Retry</button>
              </div>
            ) : activeSection === "keyboard" ? (
              <div className="settings-compact-page">
                <SectionHead title="Keyboard" />
                <Card title="Shortcuts">
                  <ShortcutList className="settings-shortcuts" shortcuts={KEYBOARD_SHORTCUTS} />
                </Card>
              </div>
            ) : (
              <>
                <fieldset className="settings-compact-page min-w-0" disabled={saving}>
                  <SectionHead title="General" />
                  <Card title="Workflow defaults">
                    <InputField
                      {...FIELDS.general.timekeeperName}
                      value={draft.operator.timekeeperName}
                      changed={draft.operator.timekeeperName !== settings.operator.timekeeperName}
                      onChange={v => patch("operator", "timekeeperName", v)}
                      placeholder="e.g. Jane Smith"
                      hint="Used for separations and I-9 checks. Leave blank to use the configured name."
                    />
                    <WorkspaceField selection={selection} select={select} />
                    <InputField
                      {...FIELDS.general.jobEndDate}
                      value={draft.annualDates.jobEndDate}
                      changed={draft.annualDates.jobEndDate !== settings.annualDates.jobEndDate}
                      onChange={v => patch("annualDates", "jobEndDate", v)}
                      placeholder="MM/DD/YYYY"
                      hint="Review this date each fiscal year."
                      mono
                    />
                  </Card>
                  <NotificationsSection notifySettings={alerts} onNotifySettingsChange={setAlerts} />
                </fieldset>
                {(isDirty || saving) && (
                  <footer className="settings-save">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mr-auto text-xs text-muted-foreground" role="status">
                        {saving ? "Saving changes…" : "Unsaved changes"}
                      </span>
                      <button type="button" className="settings-action" disabled={saving}
                        onClick={() => { setSaveStatus(""); select(undefined); setAlerts(notifySettings); setDraft(cloneOperatorSettings(settings)); }}>
                        Discard changes
                      </button>
                      <button type="button" className="settings-action settings-action-primary"
                        disabled={saving} onClick={() => void handleSave()}>
                        {saving && <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />}
                        Save changes
                      </button>
                    </div>
                  </footer>
                )}
                {error && saveStatus === "Save failed" && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
                <span role="status" className="sr-only">{saveStatus}</span>
              </>
            )}
          </div>
        </div>
        {confirmDialog}
      </DialogContent>
    </Dialog>
  );
}

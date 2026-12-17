import { useState } from "react";
import { CircleUserRound } from "lucide-react";
import { useSettingsContext } from "../hooks/useSettings";
import { openFolder, requestFolder, workspaceHost, type Selection } from "@/lib/workspace";
import { toast } from "@/lib/notify";
import { FIELDS } from "./settings-forms";

export function FinishSetup({ collapsed }: { collapsed: boolean }) {
  const { show, state: { workspace, settings } } = useSettingsContext();
  if (!workspace || !settings || (settings.operator.timekeeperName && workspace.available)) return null;
  const field = settings.operator.timekeeperName ? FIELDS.general.workspace : FIELDS.general.timekeeperName;
  return <button type="button" title="Finish setup" aria-label="Finish setup" onClick={() => show(field.id)}
    className="flex items-center justify-center gap-2 rounded-lg text-xs text-ui-info hover:bg-muted h-8 cursor-pointer">
    <CircleUserRound aria-hidden className="size-4" />{!collapsed && "Finish setup"}
  </button>;
}

export function WorkspaceField({ selection, select }: {
  selection?: Selection; select: (value?: Selection) => void;
}) {
  const { state: { workspace } } = useSettingsContext();
  const [pending, setPending] = useState(false);
  const native = workspace?.native && workspaceHost();
  const field = FIELDS.general.workspace;
  const value = selection?.path ?? workspace?.path;
  async function change() {
    setPending(true);
    try {
      const chosen = await requestFolder("choose");
      if (chosen) select(chosen.path === workspace?.path ? undefined : chosen);
    } catch (error) {
      toast.error("Folder unavailable", { description: error instanceof Error ? error.message : "Choose a local folder." });
    } finally {
      setPending(false);
    }
  }
  return <div className="ds-body-row">
    <div className="ds-field-copy min-w-0">
      <span className="ds-field-label">{field.label}</span>
      {value && <p className="break-all select-text" title={value}>{value}</p>}
      <p className="ds-field-description" id="workspace-hint">
        {native ? "Changes apply to future work. Existing files stay where they are." : "Open the packaged Windows app to manage folders."}
      </p>
      {workspace && !workspace.available && !selection && <p role="alert" className="text-destructive">Workspace unavailable. Choose another folder.</p>}
    </div>
    {native && <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className="settings-action" disabled={pending || Boolean(selection)}
        onClick={() => { setPending(true); void openFolder().finally(() => setPending(false)); }}>Open folder</button>
      <button type="button" className="settings-action" id={field.id} aria-describedby="workspace-hint"
        disabled={pending} onClick={() => void change()}>Change</button>
    </div>}
  </div>;
}

export function SetupLink({ message, close }: { message: string; close?: () => void }) {
  const { show } = useSettingsContext();
  if (!message.includes("Settings > General")) return null;
  const field = message.includes("timekeeper") ? FIELDS.general.timekeeperName : FIELDS.general.workspace;
  return <button type="button" className="underline cursor-pointer shrink-0" onClick={() => {
    close?.();
    show(field.id);
  }}>Open General</button>;
}

import { createContext, useCallback, useContext, useRef, useState, useSyncExternalStore } from "react";
import { readNotifySettings, writeNotifySettings, type NotifySettings } from "@/lib/desktop-notifications";

import {
  type CredentialStatus,
  type OperatorSettings,
  type OperatorSettingsOverride,
} from "@hr-automation/domain/settings/types";

export interface Workspace {
  path: string;
  available: boolean;
  native: boolean;
}

interface SettingsResponse {
  workspace?: Workspace;
  ok: boolean;
  settings: OperatorSettings | null;
  override: OperatorSettingsOverride | null;
  credentials: CredentialStatus;
  configuration: SettingsConfigurationState;
}

export type SettingsConfigurationState =
  | { state: "missing" }
  | { state: "valid"; override: OperatorSettingsOverride }
  | { state: "fault"; error: string; backupAvailable: boolean };

export interface UseSettings {
  /** Fully-merged settings (defaults + override), or null while loading. */
  settings: OperatorSettings | null;
  /** Read-only `.env` credential presence (booleans only). */
  credentials: CredentialStatus | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  configuration: SettingsConfigurationState | null;
  workspace?: Workspace;
  /** Persist a sparse override; returns true on success. */
  save: (override: OperatorSettingsOverride, proof?: string) => Promise<boolean>;
  /** Revert to all defaults (DELETE the override file). */
  reset: () => Promise<boolean>;
  /** Explicitly restore the last schema-valid backup. */
  recover: () => Promise<boolean>;
  /** Re-fetch from the server. */
  reload: () => void;
}

function createSettingsStore(changeNotifications: (value: NotifySettings) => void) {
  const listeners = new Set<() => void>();
  let controller: AbortController | undefined;
  let snapshot: { response?: SettingsResponse; error?: string } = {};
  function publish(value: typeof snapshot) {
    snapshot = value;
    for (const listener of listeners) listener();
  }

  async function reload() {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    try {
      const res = await fetch("/api/settings", { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const response = await res.json() as SettingsResponse;
      if (signal.aborted) return;
      if (response.settings && response.configuration?.state === "valid" && response.configuration.override.notifications) {
        changeNotifications(response.settings.notifications);
      }
      publish({ response });
    } catch (error) {
      if (!signal.aborted) publish({ error: error instanceof Error ? error.message : String(error) });
    }
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) void reload();
    return () => {
      listeners.delete(listener);
      if (!listeners.size) controller?.abort();
    };
  }
  return { reload, subscribe, getSnapshot: () => snapshot };
}

function useSettings(changeNotifications: (value: NotifySettings) => void): UseSettings {
  const [store] = useState(() => createSettingsStore(changeNotifications));
  const { response, error } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function update(path: string, init: RequestInit) {
    setSaving(true);
    setFailure(null);
    try {
      const res = await fetch("/api/settings" + path, init);
      const body = await res.json() as { ok?: boolean; error?: unknown };
      if (!res.ok || !body.ok) {
        setFailure(typeof body.error === "string" ? body.error : "Check the name and date and try again.");
        return false;
      }
      await store.reload();
      return true;
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  return {
    settings: response?.settings ?? null, workspace: response?.workspace,
    credentials: response?.credentials ?? null, configuration: response?.configuration ?? null,
    loading: !response && !error, saving, error: error ?? failure,
    reload: () => void store.reload(),
    save: (override, proof) => update("", {
      method: "POST", body: JSON.stringify(override),
      headers: { "Content-Type": "application/json", ...(proof ? { "x-workspace-proof": proof } : {}) },
    }),
    reset: () => update("", { method: "DELETE" }),
    recover: () => update("/recover", { method: "POST" }),
  };
}

interface Visit { id: "general" | "account" | "keyboard"; target?: string }

export function useSettingsDialog() {
  const [notifySettings, setNotifySettings] = useState(readNotifySettings);
  const preferences = useRef(notifySettings);
  const currentNotifications = useCallback(() => preferences.current, []);
  const changeNotifications = useCallback((value: NotifySettings) => {
    preferences.current = value;
    setNotifySettings(value);
    writeNotifySettings(value);
  }, []);
  const state = useSettings(changeNotifications);
  const [open, setOpen] = useState(false);
  const [visit, setVisit] = useState<Visit>({ id: "general" });
  const show = useCallback((target?: string) => {
    setVisit({ id: "general", target });
    setOpen(true);
  }, []);
  return { state, currentNotifications, notifySettings, changeNotifications, visit, setVisit, open, setOpen, show };
}

export const SettingsContext = createContext<ReturnType<typeof useSettingsDialog> | null>(null);

export function useSettingsContext() {
  const context = useContext(SettingsContext);
  if (!context) throw new Error("Settings provider missing");
  return context;
}

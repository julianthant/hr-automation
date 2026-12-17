import { toast } from "./notify";

interface Host extends EventTarget {
  postMessage: (command: string) => void;
}

export interface Selection {
  path: string;
  proof: string;
}

export function workspaceHost() {
  return (window as Window & { chrome?: { webview?: Host } }).chrome?.webview;
}

export function requestFolder(command: string): Promise<Selection | undefined> {
  return new Promise((resolve, reject) => {
    const host = workspaceHost();
    if (!host) throw new Error("Open the Windows app to manage folders.");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      reject(new Error("Folder request timed out. Try again."));
    }, 300_000);
    host.addEventListener("message", event => {
      const value: unknown = (event as MessageEvent).data;
      if (typeof value !== "string" || !value.startsWith("workspace|")) return;
      controller.abort();
      window.clearTimeout(timeout);
      const [, result, proof, path] = value.split("|");
      if (result === "opened" || result === "cancel") resolve(undefined);
      else if (result === "selected" && path && proof) resolve({ path, proof });
      else reject(new Error("Choose a writable folder on a local drive."));
    }, { signal: controller.signal });
    host.postMessage(command);
  });
}

export async function workspaceAction(action: "open" | "export", filename?: string, content?: string) {
  const response = await fetch("/api/workspace", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, filename, content }),
  });
  const result = await response.json() as { ok?: boolean; ticket?: string; filename?: string; error?: string };
  if (!response.ok || !result.ok) throw new Error(result.error || "Workspace unavailable.");
  return result;
}

export async function openFolder(ticket?: string) {
  try {
    const command = ticket ?? (await workspaceAction("open")).ticket;
    if (!command) throw new Error("Open the Windows app to manage folders.");
    await requestFolder(command);
  } catch {
    toast.error("Could not open folder", { description: "Check the workspace in Settings > General." });
  }
}

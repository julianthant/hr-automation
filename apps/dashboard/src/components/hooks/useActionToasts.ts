import { toast } from "@/lib/notify";
import { notify, NOTIFY_KINDS } from "@/lib/notifications";

export type ActionKind = "cancel-running" | "cancel-queued";

interface RegisteredToast {
  toastId: string | number;
  workflow: string;
  id: string;
  runId: string;
  kind: ActionKind;
  subject?: string;
  registeredAt: number;
  fallbackTimer?: ReturnType<typeof setTimeout>;
}

function key(workflow: string, id: string, runId: string, kind: ActionKind): string {
  return `${workflow}|${id}|${runId}|${kind}`;
}

const registry = new Map<string, RegisteredToast>();

export interface RegisterActionToastOpts {
  toastId: string | number;
  workflow: string;
  id: string;
  runId: string;
  kind: ActionKind;
  subject?: string;
  timeoutMs?: number;
  fallbackMessage?: string;
  fallbackDescription?: string;
}

export function registerActionToast(opts: RegisterActionToastOpts): void {
  const k = key(opts.workflow, opts.id, opts.runId, opts.kind);
  const prev = registry.get(k);
  if (prev?.fallbackTimer) clearTimeout(prev.fallbackTimer);

  const timeoutMs = opts.timeoutMs ?? 10_000;
  const fallbackMessage = opts.fallbackMessage ?? "Still in progress";
  const fallbackDescription =
    opts.fallbackDescription ??
    "No terminal state observed yet — check the entry status directly.";

  const fallbackTimer = setTimeout(() => {
    const stillPending = registry.get(k);
    if (!stillPending) return;
    toast.loading(fallbackMessage, {
      id: stillPending.toastId,
      description: fallbackDescription,
    });
  }, timeoutMs);

  registry.set(k, {
    toastId: opts.toastId,
    workflow: opts.workflow,
    id: opts.id,
    runId: opts.runId,
    kind: opts.kind,
    subject: opts.subject,
    registeredAt: Date.now(),
    fallbackTimer,
  });
}

export function clearActionToast(
  workflow: string,
  id: string,
  runId: string,
  kind: ActionKind,
): void {
  const k = key(workflow, id, runId, kind);
  const reg = registry.get(k);
  if (reg?.fallbackTimer) clearTimeout(reg.fallbackTimer);
  registry.delete(k);
}

interface EntryShape {
  workflow: string;
  id: string;
  runId?: string;
  status: string;
  step?: string;
  error?: string;
}

export function resolveActionToastsForEntry(entry: EntryShape): void {
  if (!entry.runId) return;
  const isCancelled = entry.status === "failed" && entry.step === "cancelled";
  const isDone = entry.status === "done";
  const isFailed = entry.status === "failed" && !isCancelled;

  if (!isCancelled && !isDone && !isFailed) return;

  for (const kind of ["cancel-running", "cancel-queued"] as const) {
    const k = key(entry.workflow, entry.id, entry.runId, kind);
    const reg = registry.get(k);
    if (!reg) continue;
    const label = reg.subject?.trim() || entry.id;

    if (isCancelled) {
      toast.success(`Cancelled ${label}`, {
        id: reg.toastId,
        description:
          kind === "cancel-running"
            ? "Workflow stopped at step boundary; daemon ready for next item."
            : "Removed from queue.",
      });
      notify({
        kind: NOTIFY_KINDS.runCancelled,
        title: `Cancelled ${label}`,
        description:
          kind === "cancel-running" ? "Workflow stopped at step boundary." : "Removed from queue.",
        source: entry.workflow,
        subject: reg.subject,
        entityRef: { workflow: entry.workflow, id: entry.id, runId: entry.runId },
        toast: false,
      });
    } else if (isDone) {
      toast.success(`${label} completed`, {
        id: reg.toastId,
        description: "The item finished before the cancel could take effect.",
      });
    } else if (isFailed) {
      toast.error(`${label} failed`, {
        id: reg.toastId,
        description: entry.error ?? "Different error than cancellation.",
      });
    }
    clearActionToast(entry.workflow, entry.id, entry.runId, kind);
  }
}

export function __resetActionToastRegistry(): void {
  for (const reg of registry.values()) {
    if (reg.fallbackTimer) clearTimeout(reg.fallbackTimer);
  }
  registry.clear();
}

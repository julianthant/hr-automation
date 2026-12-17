import { Toast } from "@base-ui/react/toast";

export interface ToastOptions {
  id?: string | number;
  description?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
}

// Stable across workflow changes so loading messages resolve even after the
// action button unmounts. Base UI updates an existing id in place.
export const toastManager = Toast.createToastManager();
export const TOAST_DURATION = {
  success: 3000, info: 3000, message: 3000, warning: 3000, error: 12000, loading: 0,
} as const;

const byTitle = new Map<string, string>();
let nextId = 0;
function show(type: keyof typeof TOAST_DURATION) {
  return (title: string, options: ToastOptions = {}) => {
    const duration = options.duration ?? TOAST_DURATION[type];
    const id = String(options.id ?? ("toast-" + ++nextId));
    // Independent pending actions can have identical titles but distinct ids.
    const dedupe = options.id === undefined && type !== "loading";
    if (dedupe) {
      const previous = byTitle.get(title);
      if (previous) toastManager.close(previous);
      byTitle.set(title, id);
    }
    return toastManager.add({
      id, title, type, description: options.description,
      actionProps: options.action && { children: options.action.label, onClick: options.action.onClick },
      timeout: Number.isFinite(duration) ? duration : 0,
      onClose: () => { if (byTitle.get(title) === id) byTitle.delete(title); },
    });
  };
}

export const toast = Object.assign(show("message"), {
  message: show("message"), success: show("success"), info: show("info"),
  warning: show("warning"), error: show("error"), loading: show("loading"),
  dismiss: (id?: string | number) => toastManager.close(id === undefined ? undefined : String(id)),
});

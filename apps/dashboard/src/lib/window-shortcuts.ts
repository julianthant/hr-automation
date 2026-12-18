import { isEditableFocus } from "./utils.js";

export function shortcutBlocked(event: KeyboardEvent) {
  return event.defaultPrevented || event.isComposing || isEditableFocus(event.target) ||
    Boolean(document.querySelector('[data-state="open"]:is([role="dialog"], [role="menu"])'));
}

export function windowShortcuts(handle: (event: KeyboardEvent) => void, capture = false) {
  return (element: HTMLElement | null) => {
    const view = element?.ownerDocument.defaultView;
    if (!view) return;
    view.addEventListener("keydown", handle, capture);
    return () => view.removeEventListener("keydown", handle, capture);
  };
}

export function windowShortcuts(handle: (event: KeyboardEvent) => void, capture = false) {
  return (element: HTMLElement | null) => {
    const view = element?.ownerDocument.defaultView;
    if (!view) return;
    view.addEventListener("keydown", handle, capture);
    return () => view.removeEventListener("keydown", handle, capture);
  };
}

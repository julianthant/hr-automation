import type { AnyOcrPreviewRecord as AnyPreviewRecord } from "@/lib/ocr-downstream-registry.js";

type PrepStorageV1 = {
  v: 1;
  edits: Record<number, AnyPreviewRecord>;
  removed?: number[];
};

function loadPrepStorage(rawKey: string): { edits: Record<number, AnyPreviewRecord>; removed: Set<number> } {
  if (!rawKey) return { edits: {}, removed: new Set() };
  try {
    const raw = window.localStorage.getItem(rawKey);
    if (!raw) return { edits: {}, removed: new Set() };
    const p = JSON.parse(raw) as PrepStorageV1 | Record<string, AnyPreviewRecord>;
    if (p && typeof p === "object" && "v" in p && (p as PrepStorageV1).v === 1) {
      const v1 = p as PrepStorageV1;
      return { edits: v1.edits ?? {}, removed: new Set(v1.removed ?? []) };
    }
    return { edits: p, removed: new Set() };
  } catch {
    return { edits: {}, removed: new Set() };
  }
}

type Draft = ReturnType<typeof loadPrepStorage>;

export function createPrepDraft(storageKey: string, publish: (draft: Draft) => void) {
  let current = loadPrepStorage(storageKey);
  let pending: ReturnType<typeof setTimeout> | undefined;
  let active = false;

  function flush() {
    if (pending === undefined) return;
    clearTimeout(pending);
    pending = undefined;
    const { edits, removed } = current;
    try {
      if (!Object.keys(edits).length && !removed.size) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify({ v: 1, edits, removed: [...removed] }));
    } catch (error) {
      console.warn("Could not persist review edits", error);
    }
  }

  function update(next: Draft) {
    if (!active || !storageKey) return;
    current = next;
    publish(next);
    clearTimeout(pending);
    pending = setTimeout(flush, 300);
    if (document.hidden) flush();
  }

  function setLocalEdits(change: (prior: Draft["edits"]) => Draft["edits"]) {
    const edits = change(current.edits);
    if (edits !== current.edits) update({ ...current, edits });
  }

  function remove(index: number) {
    const edits = { ...current.edits };
    delete edits[index];
    update({ edits, removed: new Set(current.removed).add(index) });
  }

  function clear() {
    if (!active) return false;
    update({ edits: {}, removed: new Set() });
    flush();
    return true;
  }

  function attach() {
    active = true;
    return () => {
      active = false;
      flush();
    };
  }

  return { initial: current, attach, flush, setLocalEdits, remove, clear };
}

import { useCallback, useRef } from "react";
import type { createPrepDraft } from "../ocr/prep-draft.js";

export interface UsePrepCursorOpts {
  storageKey: string;
  enabled: boolean;
  recordCount: number;
  draft: Pick<ReturnType<typeof createPrepDraft>, "attach" | "flush">;
}

function restore(root: HTMLElement, key: string) {
  const pairs = Array.from(root.querySelectorAll<HTMLElement>("[data-pair-index]"));
  try {
    const index = Number(localStorage.getItem(key));
    if (index > 0 && Number.isInteger(index)) {
      const target = pairs.find(node => Number(node.dataset.pairIndex) === index) ?? pairs.at(-1);
      target?.scrollIntoView({ block: "start", behavior: "auto" });
    }
  } catch (error) {
    console.warn("Could not restore review position", error);
  }
  return pairs;
}

export function watchReview(root: HTMLElement, key: string, draft: UsePrepCursorOpts["draft"], count: number) {
  const detach = draft.attach();
  let pending: ReturnType<typeof setTimeout> | undefined;
  let index = "";
  let tracking = true;

  function flushCursor() {
    if (pending === undefined) return;
    clearTimeout(pending);
    pending = undefined;
    try {
      localStorage.setItem(key, index);
    } catch (error) {
      console.warn("Could not save review position", error);
    }
  }

  const observer = new IntersectionObserver(entries => {
    if (!tracking) return;
    const best = entries.filter(e => e.isIntersecting && e.intersectionRatio > 0)
      .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
    const next = best?.target.getAttribute("data-pair-index");
    if (!next || !Number.isInteger(Number(next))) return;
    index = next;
    clearTimeout(pending);
    pending = setTimeout(flushCursor, 250);
  }, { root, threshold: [0.25, 0.5, 0.75, 1] });
  if (count) for (const pair of restore(root, key)) observer.observe(pair);
  function flush() {
    draft.flush();
    flushCursor();
  }
  const hide = () => { if (document.hidden) flush(); };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", hide);

  function stop() {
    if (!tracking) return;
    tracking = false;
    observer.disconnect();
    window.removeEventListener("pagehide", flush);
    document.removeEventListener("visibilitychange", hide);
    detach();
    flush();
  }

  function clear() {
    clearTimeout(pending);
    pending = undefined;
    stop();
    try {
      localStorage.removeItem(key);
    } catch (error) {
      console.warn("Could not clear review position", error);
    }
  }
  return { clear, stop };
}

export function usePrepCursor({ storageKey, enabled, recordCount, draft }: UsePrepCursorOpts) {
  const watch = useRef<ReturnType<typeof watchReview> | null>(null);
  const containerRef = useCallback((root: HTMLDivElement | null) => {
    if (!root || !enabled || !storageKey) return;
    const current = watchReview(root, storageKey, draft, recordCount);
    watch.current = current;
    return () => {
      watch.current = null;
      current.stop();
    };
  }, [enabled, storageKey, recordCount, draft]);
  const clear = useCallback(() => watch.current?.clear(), []);
  return { containerRef, clear };
}

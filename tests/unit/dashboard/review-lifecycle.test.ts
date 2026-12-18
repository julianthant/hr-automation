import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { watchPageImage } from "../../../apps/dashboard/src/components/shared/PdfPagePreview.js";
import { derivePreviewApprovalGate, type PreviewPageStatus } from "../../../apps/dashboard/src/components/ocr/preview-gate.js";
import { createPrepDraft } from "../../../apps/dashboard/src/components/ocr/prep-draft.js";
import { watchReview } from "../../../apps/dashboard/src/components/hooks/usePrepCursor.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function image(complete = false, naturalWidth = 0) {
  const target = Object.assign(new EventTarget(), { complete, naturalWidth });
  const statuses: PreviewPageStatus[] = [];
  const stop = watchPageImage(target as HTMLImageElement, status => statuses.push(status));
  const blocked = () => derivePreviewApprovalGate({
    selectedCount: 1, requiredPages: [1], previewStatusByPage: { 1: statuses.at(-1) },
  }).blocked;
  return { target, statuses, stop, blocked };
}

test("a load event without complete pixels does not prove the page", () => {
  vi.useFakeTimers();
  const page = image(false, 150);
  page.target.dispatchEvent(new Event("load"));
  assert.equal(page.blocked(), true);
  page.target.complete = true;
  page.target.dispatchEvent(new Event("load"));
  assert.equal(page.blocked(), false);
  page.target.dispatchEvent(new Event("error"));
  vi.advanceTimersByTime(15000);
  assert.deepEqual(page.statuses, ["ok"]);
  assert.equal(vi.getTimerCount(), 0);
});

test("cached pages require a nonzero width and an error stays closed", () => {
  assert.equal(image(true, 10).blocked(), false);
  assert.deepEqual(image(true, 0).statuses, ["error"]);
  const page = image();
  page.target.dispatchEvent(new Event("error"));
  Object.assign(page.target, { complete: true, naturalWidth: 12 });
  page.target.dispatchEvent(new Event("load"));
  assert.deepEqual(page.statuses, ["error"]);
  assert.equal(page.blocked(), true);
});

test("only a completed current image can recover a lost load event at the deadline", () => {
  vi.useFakeTimers();
  const stale = image();
  stale.stop();
  const stalled = image(false, 20);
  const recovered = image();
  Object.assign(recovered.target, { complete: true, naturalWidth: 12 });
  Object.assign(stale.target, { complete: true, naturalWidth: 12 });
  stale.target.dispatchEvent(new Event("load"));
  vi.advanceTimersByTime(14999);
  assert.equal(recovered.blocked(), true);
  vi.advanceTimersByTime(1);
  assert.deepEqual(stale.statuses, []);
  assert.deepEqual(stalled.statuses, ["error"]);
  assert.equal(stalled.blocked(), true);
  assert.equal(recovered.blocked(), false);
  assert.equal(vi.getTimerCount(), 0);
});

function review() {
  vi.useFakeTimers();
  const values = new Map<string, string>([["cursor", "12"]]);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  const focus = vi.fn();
  const root = { querySelectorAll: () => [{ dataset: { pairIndex: "4" }, scrollIntoView: focus }] };
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: storage }));
  let show!: (index: number) => void;
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(deliver: IntersectionObserverCallback) {
      show = index => deliver([{
        isIntersecting: true, intersectionRatio: 0.8, target: { getAttribute: () => String(index) },
      } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    observe() { return; }
    disconnect = disconnect;
  });
  const draft = createPrepDraft("edits", vi.fn());
  const watch = watchReview(root as unknown as HTMLElement, "cursor", draft, 1);
  return { draft, watch, doc, show, values, focus, disconnect };
}

test("hiding flushes the latest edit and cursor, restoring starts another debounce", () => {
  const { draft, watch, doc, show, values, focus } = review();
  assert.equal(focus.mock.calls.length, 1);
  draft.remove(1);
  draft.remove(4);
  show(3);
  assert.equal(values.has("edits"), false);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(JSON.parse(values.get("edits")!), { v: 1, edits: {}, removed: [1, 4] });
  assert.equal(values.get("cursor"), "3");
  doc.hidden = false;
  draft.remove(8);
  window.dispatchEvent(new Event("pagehide"));
  assert.deepEqual(JSON.parse(values.get("edits")!), { v: 1, edits: {}, removed: [1, 4, 8] });
  watch.stop();
  assert.equal(vi.getTimerCount(), 0);
});

test("cursor updates cannot shorten the edit debounce", () => {
  const { draft, watch, show, values } = review();
  show(4);
  draft.remove(1);
  vi.advanceTimersByTime(250);
  assert.equal(values.get("cursor"), "4");
  assert.equal(values.has("edits"), false);
  vi.advanceTimersByTime(50);
  assert.equal(values.has("edits"), true);
  watch.stop();
});

test("a rapid review switch saves outstanding edits once and rejects late writes", () => {
  const { draft, watch, show, values, disconnect } = review();
  draft.remove(2);
  show(0);
  watch.stop();
  assert.equal(disconnect.mock.calls.length, 1);
  const reopened = createPrepDraft("edits", vi.fn());
  assert.deepEqual([...reopened.initial.removed], [2]);
  const detach = reopened.attach();
  reopened.remove(3);
  draft.remove(9);
  show(2);
  vi.advanceTimersByTime(300);
  assert.deepEqual(JSON.parse(values.get("edits")!), { v: 1, edits: {}, removed: [2, 3] });
  assert.equal(values.get("cursor"), "0");
  detach();
});

test("clearing a completed review cannot resurrect a pending cursor or draft", () => {
  const { draft, watch, show, values } = review();
  draft.remove(2);
  show(1);
  draft.clear();
  watch.clear();
  show(4);
  window.dispatchEvent(new Event("pagehide"));
  vi.advanceTimersByTime(1000);
  assert.equal(values.size, 0);
});

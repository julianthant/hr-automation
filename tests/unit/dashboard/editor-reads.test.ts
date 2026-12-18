import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { afterEach, test, vi } from "vitest";
import { createReadResource } from "../../../apps/dashboard/src/components/hooks/read-resource.js";
import { readDesign } from "../../../apps/dashboard/src/components/workflow-modifier/useWorkflowDesign.js";
import { readDataBank } from "../../../apps/dashboard/src/components/workflow-modifier/useDataBank.js";
import { readPresentation, readWorkflowList } from "../../../apps/dashboard/src/components/workflow-modifier/useWorkflowPresentation.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a post-save list refresh wins over old metadata and the last good picker survives a failed reload", async () => {
  const initial = Promise.withResolvers<Response>();
  const workflows = [{ name: "sample", label: "Sample", hasOverride: true }];
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockReturnValueOnce(initial.promise)
    .mockResolvedValueOnce(Response.json({ ok: true, workflows }))
    .mockResolvedValueOnce(Response.json({ ok: false }));
  vi.stubGlobal("fetch", fetcher);
  const list = createReadResource("/api/workflow-presentation", readWorkflowList);
  const stop = list.subscribe(() => {});
  list.refresh();
  await setImmediate();
  initial.resolve(Response.json({ ok: true, workflows: [] }));
  await setImmediate();
  assert.deepEqual(list.peek().data, workflows);
  list.refresh();
  await setImmediate();
  assert.ok(list.peek().error);
  assert.deepEqual(list.peek().data, workflows);
  stop();
  list.refresh();
  assert.equal(fetcher.mock.calls.length, 3);
});

test("presentation and design reject a mismatched workflow and never resurrect a deleted design", async () => {
  const late = Promise.withResolvers<Response>();
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockResolvedValueOnce(Response.json({ ok: true, base: { name: "other" } }))
    .mockResolvedValueOnce(Response.json({ ok: true, spec: { workflow: "other" } }))
    .mockReturnValueOnce(late.promise);
  vi.stubGlobal("fetch", fetcher);
  await assert.rejects(readPresentation("sample", new AbortController().signal), /Invalid workflow presentation/);
  const design = createReadResource("sample", readDesign);
  const stop = design.subscribe(() => {});
  await setImmediate();
  assert.ok(design.peek().error);
  design.refresh();
  design.replace(null);
  late.resolve(Response.json({ ok: true, spec: { workflow: "sample" } }));
  await setImmediate();
  assert.deepEqual(design.peek(), { loading: false, data: null });
  assert.ok(fetcher.mock.calls[2][1].signal.aborted);
  stop();
});

test("a missing optional Data Bank completes with null and a failed read can recover after remount", async () => {
  const fetcher = vi.fn<(url: string, init: RequestInit & { signal: AbortSignal }) => Promise<Response>>().mockResolvedValueOnce(Response.json({ ok: true, bank: null }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ ok: true, bank: { workflows: [] } }));
  vi.stubGlobal("fetch", fetcher);
  const bank = createReadResource("/api/data-bank", readDataBank);
  const stop = bank.subscribe(() => {});
  await setImmediate();
  assert.deepEqual(bank.peek(), { data: null, loading: false });
  bank.refresh();
  await setImmediate();
  assert.equal(bank.peek().error?.message, "offline");
  stop();
  const close = bank.subscribe(() => {});
  await setImmediate();
  assert.deepEqual(bank.peek().data, { workflows: [] });
  close();
});

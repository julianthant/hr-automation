import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { PDFDocument } from "pdf-lib";
import { afterEach, test, vi } from "vitest";
import { checkDuplicates, countPages } from "../../../apps/dashboard/src/components/run-modal/file-validation.js";
import { createReadResource } from "../../../apps/dashboard/src/components/hooks/read-resource.js";
import { createCachedResource } from "../../../apps/dashboard/src/components/hooks/resource-factory.js";
import { createSharePointStatus } from "../../../apps/dashboard/src/components/hooks/useSharePointStatus.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("a delayed file with the same name cannot replace the selected PDF page count", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.addPage();
  const selected = new File([new Uint8Array(await pdf.save())], "same.pdf");
  const delayed = Promise.withResolvers<ArrayBuffer>();
  const other = new File([], "same.pdf");
  vi.spyOn(other, "arrayBuffer").mockReturnValue(delayed.promise);
  const old = createReadResource(other, countPages);
  old.subscribe(() => assert.fail("dismissed PDF"))();
  const current = createReadResource(selected, countPages);
  const ready = Promise.withResolvers<void>();
  const stop = current.subscribe(() => ready.resolve());
  await ready.promise;
  assert.equal(current.peek().data, 2);
  delayed.resolve(new ArrayBuffer(0));
  await setImmediate();
  assert.equal(old.peek().error, undefined);
  assert.equal(current.peek().data, 2);
  stop();
  await assert.rejects(countPages(new File([], "broken.pdf"), new AbortController().signal));
});

test("cancelled hashing never requests duplicate data and a failed check blocks until a verified retry", async () => {
  const file = new File(["abc"], "test.pdf");
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ ok: false, error: "try again" }))
    .mockResolvedValueOnce(Response.json({ ok: true, priorRuns: [] }));
  vi.stubGlobal("fetch", fetcher);
  const validation = createReadResource([file], checkDuplicates);
  validation.subscribe(() => {})();
  await setImmediate();
  assert.equal(fetcher.mock.calls.length, 0);
  let result = Promise.withResolvers<void>();
  const stop = validation.subscribe(() => { if (!validation.peek().loading) result.resolve(); });
  await result.promise;
  assert.equal(validation.peek().error?.message, "try again");
  assert.equal(validation.peek().data, undefined);
  result = Promise.withResolvers<void>();
  validation.refresh();
  await result.promise;
  assert.deepEqual(validation.peek().data, []);
  assert.equal(fetcher.mock.calls[1][0],
    "/api/oath-upload/check-duplicate?hash=ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  stop();
});

test("duplicate groups follow selection order even when the last file finishes first", async () => {
  const files = ["abc", "", "def"].map((data, i) => new File([data], i + ".pdf"));
  const delayed = Promise.withResolvers<Response>();
  const sent = Promise.withResolvers<void>();
  let count = 0;
  vi.stubGlobal("fetch", (url: string) => {
    count++;
    if (count === 3) sent.resolve();
    if (url.endsWith("15ad")) return delayed.promise;
    return Response.json({ ok: true, priorRuns: url.endsWith("b855") ? [] : [{ runId: "prior" }] });
  });
  const result = checkDuplicates(files, new AbortController().signal);
  await sent.promise;
  delayed.resolve(Response.json({ ok: true, priorRuns: [{ runId: "prior" }] }));
  assert.deepEqual((await result).map(group => group.fileName), ["0.pdf", "2.pdf"]);
});

test("opening a warmed picker refreshes once, keeps the prior listing on failure, and retries on reopen", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(["warm"]).mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(["fresh"]);
  const listings = createCachedResource<string[]>({ fetcher, fallback: [] });
  listings.prefetch();
  await setImmediate();
  const close = listings.subscribeFresh(() => {});
  const stop = listings.subscribeFresh(() => {});
  assert.deepEqual(listings.peek(), ["warm"]);
  await setImmediate();
  assert.ok(listings.peekError());
  assert.equal(fetcher.mock.calls.length, 2);
  close();
  stop();
  const done = listings.subscribeFresh(() => {});
  await setImmediate();
  assert.deepEqual(listings.peek(), ["fresh"]);
  assert.equal(listings.peekError(), false);
  done();
});

test("a fresh picker invalidates a detached refresh without publishing its late failure", async () => {
  const stale = Promise.withResolvers<string[]>();
  const fetcher = vi.fn<(signal: AbortSignal) => Promise<string[]>>()
    .mockReturnValueOnce(stale.promise).mockResolvedValueOnce(["new"]);
  const listings = createCachedResource<string[]>({ fetcher, fallback: [] });
  listings.subscribeFresh(() => {})();
  const close = listings.subscribeFresh(() => {});
  assert.ok(fetcher.mock.calls[0][0].aborted);
  stale.reject(new Error("stale"));
  await setImmediate();
  assert.deepEqual(listings.peek(), ["new"]);
  assert.equal(listings.peekError(), false);
  close();
});

test("only a new completion during an active SharePoint poll invalidates the roster", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const refresh = vi.fn();
  const status = createSharePointStatus(refresh);
  const completion = (ts: string) => Response.json({ queued: [], lastCompletion: { ts, ok: true } });
  const late = Promise.withResolvers<Response>();
  const fetcher = vi.fn().mockResolvedValueOnce(completion("one")).mockResolvedValueOnce(completion("one"))
    .mockResolvedValueOnce(completion("two")).mockReturnValueOnce(late.promise);
  vi.stubGlobal("fetch", fetcher);
  const close = status.subscribe(() => {});
  await setImmediate();
  vi.advanceTimersByTime(2500);
  await setImmediate();
  assert.equal(refresh.mock.calls.length, 1);
  vi.advanceTimersByTime(2500);
  await setImmediate();
  assert.equal(refresh.mock.calls.length, 2);
  vi.advanceTimersByTime(2500);
  close();
  late.resolve(completion("three"));
  await setImmediate();
  assert.equal(refresh.mock.calls.length, 2);
  assert.equal(status.peek(), null);
  assert.equal(vi.getTimerCount(), 0);
});

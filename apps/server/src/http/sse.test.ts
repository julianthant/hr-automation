import assert from "node:assert/strict";
import { test } from "vitest";
import { getActiveHonoSseStreamCountForTests, sseResponse } from "./sse.js";

test("disconnect during startup releases a late subscription exactly once", async () => {
  const controller = new AbortController();
  const request = new Request("http://127.0.0.1/events/hub", { signal: controller.signal });
  const started = Promise.withResolvers<() => void>();
  let stopped = 0;
  const response = sseResponse(() => started.promise, request);
  assert.equal(getActiveHonoSseStreamCountForTests(), 1);
  controller.abort();
  assert.equal(getActiveHonoSseStreamCountForTests(), 0);
  started.resolve(() => { stopped++; });
  await response.body!.cancel();
  assert.equal(stopped, 1);
});

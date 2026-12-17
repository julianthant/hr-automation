import assert from "node:assert/strict";
import { Hono } from "hono";
import { test } from "vitest";
import { registerDaemonStopRoute } from "./routes/daemon-stop.js";

test("stop validates the workflow before dispatch and only a boolean true forces cancellation", async () => {
  const app = new Hono();
  const calls: Array<[string, boolean]> = [];
  registerDaemonStopRoute(app, async (workflow, force) => {
    calls.push([workflow, force]);
    return {
      ok: true, workflow, force, stopped: 3, daemonsStopped: 2, processesKilled: 1,
      browsersKilled: 0, queuedCancelled: force ? 4 : 0, phantomsCleared: 1,
    };
  }, String);
  const post = (workflow: string, force: unknown) => app.request("/api/daemon/stop", {
    method: "POST", body: JSON.stringify({ workflow, force }),
    headers: { "Content-Type": "application/json" },
  });

  assert.equal((await post("  ", true)).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await post(" onboarding ", "true")).status, 200);
  const result = await post("onboarding", true);
  assert.deepEqual(calls, [["onboarding", false], ["onboarding", true]]);
  assert.deepEqual(await result.json(), {
    ok: true, workflow: "onboarding", force: true, stopped: 3, daemonsStopped: 2, processesKilled: 1,
    browsersKilled: 0, queuedCancelled: 4, phantomsCleared: 1,
  });
});

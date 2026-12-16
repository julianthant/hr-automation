import assert from "node:assert/strict";
import { Command } from "commander";
import { afterEach, test, vi } from "vitest";
import { registerDashboardCommand } from "./dashboard.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

test("desktop startup serves the compiled dashboard on the requested host and isolated tracker", async () => {
  vi.stubEnv("HRAUTO_TRACKER_DIR", "temporary-tracker");
  vi.stubEnv("HR_AUTOMATION_DUO_WEBAUTHN", "0");
  vi.stubEnv("CAPTURE_NGROK", undefined);
  vi.stubEnv("CAPTURE_NGROK_URL", undefined);
  vi.stubEnv("CAPTURE_PUBLIC_URL", undefined);
  const program = new Command();
  const start = vi.fn();
  registerDashboardCommand(program, start);
  await program.parseAsync(["dashboard", "--prod", "--no-clean", "--host", "127.0.0.1", "--port", "3988"], { from: "user" });
  assert.deepEqual(start.mock.calls, [["all", 3988, {
    dir: "temporary-tracker", host: "127.0.0.1", noClean: true, serveStatic: true,
  }]]);
  assert.equal(process.env.HR_AUTOMATION_DUO_WEBAUTHN, "0");
});

test("an invalid port fails before opening a server", async () => {
  const program = new Command();
  const start = vi.fn();
  registerDashboardCommand(program, start);
  await assert.rejects(program.parseAsync(["dashboard", "--port", "0"], { from: "user" }), /positive integer/);
  assert.equal(start.mock.calls.length, 0);
});

import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("sharepoint-download: registers as kernel workflow on import", async () => {
  // vi.resetModules() gives the workflow file a fresh registry to register
  // into. We must then re-import both the registry and the workflow module
  // so getByName queries the same instance the workflow just registered
  // into — the statically-imported registry.js would point at a different
  // (cleared) module instance.
  vi.resetModules();
  const { getByName } = await import("@hr-automation/runtime/kernel/registry");
  await import("@hr-automation/workflows/sharepoint-download/workflow");
  const meta = getByName("sharepoint-download");
  assert.ok(meta, "sharepoint-download should be registered");
  assert.equal(meta.label, "SharePoint Download");
  // authSteps: true → kernel auto-prepends `auth:sharepoint` before the
  // declared steps. The workflow must appear in the dropdown with 3 effective
  // phases (auth + navigate + download).
  assert.deepEqual(meta.steps, ["auth:sharepoint", "navigate", "download"]);
  assert.deepEqual(meta.systems, ["sharepoint"]);
  assert.deepEqual(meta.detailFields, [
    { key: "label", label: "Spreadsheet" },
    { key: "filename", label: "File" },
    { key: "path", label: "Saved to" },
  ]);
});

test("buildSharePointRosterDownloadHandler: fires kernel runWorkflow and returns 202", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "sp-handler-"));
  t.onTestFinished(() => rmSync(tmp, { recursive: true, force: true }));

  const { buildSharePointRosterDownloadHandler, _resetInFlightForTests } =
    await import("@hr-automation/workflows/sharepoint-download/handler");

  _resetInFlightForTests();

  type CapturedInput = { id: string; label: string; url: string; outDir: string };
  const captured: CapturedInput[] = [];
  const handler = buildSharePointRosterDownloadHandler({
    outDir: tmp,
    getEnv: (name) =>
      name === "ONBOARDING_ROSTER_URL" ? "https://example.com/file.xlsx" : undefined,
    // Mock the kernel runner — don't actually launch a browser. We delay
    // to simulate the real run taking time, so the handler's 202 must be
    // returned BEFORE this promise resolves.
    runWorkflowFn: async (_wf, input) => {
      captured.push(input as CapturedInput);
      await new Promise((resolve) => setTimeout(resolve, 50));
    },
  });

  const start = Date.now();
  const res = await handler({ id: "onboarding" });
  const elapsed = Date.now() - start;

  assert.equal(res.kind, "accepted");
  assert.ok("ok" in res.value && res.value.ok, "response should be ok:true");
  if ("ok" in res.value && res.value.ok) {
    assert.equal(res.value.id, "onboarding");
    assert.equal(res.value.label, "Onboarding Roster");
    assert.equal(res.value.status, "launched");
  }
  assert.ok(elapsed < 40, `handler should return before 50ms mock runWorkflow (got ${elapsed}ms)`);

  // Let the background run complete so the lock clears.
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(captured.length, 1, "runWorkflow should be called exactly once");
  const input = captured[0];
  assert.equal(input.id, "onboarding");
  assert.equal(input.label, "Onboarding Roster");
  assert.equal(input.url, "https://example.com/file.xlsx");
});

test("buildSharePointRosterDownloadHandler: default outDir is data/rosters (PATHS.dataRostersDir)", async () => {
  const { buildSharePointRosterDownloadHandler, _resetInFlightForTests } =
    await import("@hr-automation/workflows/sharepoint-download/handler");
  const { PATHS } = await import("@hr-automation/services/config");
  _resetInFlightForTests();

  const captured: Array<{ outDir: string }> = [];
  const handler = buildSharePointRosterDownloadHandler({
    // NOTE: no `outDir` option → exercises the defaultOutDir resolution.
    getEnv: (name) => (name === "ONBOARDING_ROSTER_URL" ? "https://example.com/file.xlsx" : undefined),
    runWorkflowFn: async (_wf, input) => {
      captured.push(input as { outDir: string });
    },
  });

  const res = await handler({ id: "onboarding" });
  assert.equal(res.kind, "accepted");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(captured.length, 1, "runWorkflow called once");
  assert.equal(
    captured[0].outDir,
    PATHS.dataRostersDir,
    "download outDir must land under data/rosters, not .tracker/sharepoint",
  );
});

test("buildSharePointRosterDownloadHandler: options.outDir overrides the data/rosters default", async (t) => {
  const custom = mkdtempSync(join(tmpdir(), "sp-custom-"));
  t.onTestFinished(() => rmSync(custom, { recursive: true, force: true }));

  const { buildSharePointRosterDownloadHandler, _resetInFlightForTests } =
    await import("@hr-automation/workflows/sharepoint-download/handler");
  _resetInFlightForTests();

  const captured: Array<{ outDir: string }> = [];
  const handler = buildSharePointRosterDownloadHandler({
    outDir: custom,
    getEnv: (name) => (name === "ONBOARDING_ROSTER_URL" ? "https://example.com/file.xlsx" : undefined),
    runWorkflowFn: async (_wf, input) => {
      captured.push(input as { outDir: string });
    },
  });

  const res = await handler({ id: "onboarding" });
  assert.equal(res.kind, "accepted");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(captured.length, 1);
  assert.equal(captured[0].outDir, custom);
});

test("buildSharePointRosterDownloadHandler: 400 when env var unset", async () => {
  const { buildSharePointRosterDownloadHandler, _resetInFlightForTests } =
    await import("@hr-automation/workflows/sharepoint-download/handler");
  _resetInFlightForTests();

  const handler = buildSharePointRosterDownloadHandler({
    getEnv: () => undefined,
  });
  const res = await handler({ id: "onboarding" });
  assert.equal(res.kind, "invalid");
  assert.ok("ok" in res.value && !res.value.ok);
  if ("ok" in res.value && !res.value.ok) {
    assert.match(res.value.error, /ONBOARDING_ROSTER_URL/);
  }
});

test("buildSharePointRosterDownloadHandler: 404 on unknown id", async () => {
  const { buildSharePointRosterDownloadHandler, _resetInFlightForTests } =
    await import("@hr-automation/workflows/sharepoint-download/handler");
  _resetInFlightForTests();

  const handler = buildSharePointRosterDownloadHandler({
    getEnv: () => "https://example.com",
  });
  const res = await handler({ id: "bogus" });
  assert.equal(res.kind, "missing");
});

test("buildSharePointRosterDownloadHandler: queues a fresh concurrent run behind the current one", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "sp-queue-"));
  t.onTestFinished(() => rmSync(tmp, { recursive: true, force: true }));

  const { buildSharePointRosterDownloadHandler, getSharePointDownloadStatus, _resetInFlightForTests } =
    await import("@hr-automation/workflows/sharepoint-download/handler");
  _resetInFlightForTests();

  const started: string[] = [];
  const handler = buildSharePointRosterDownloadHandler({
    outDir: tmp,
    getEnv: () => "https://example.com/file.xlsx",
    runWorkflowFn: async (_wf, input) => {
      started.push((input as { id: string }).id);
      await new Promise((resolve) => setTimeout(resolve, 100));
    },
  });

  const first = handler({ id: "onboarding" });
  // Wait one tick so the first handler flips the lock before the second call.
  await new Promise((resolve) => setImmediate(resolve));
  const second = await handler({ id: "onboarding" });
  assert.equal(second.kind, "accepted");
  assert.ok("ok" in second.value && second.value.ok);
  if ("ok" in second.value && second.value.ok) {
    assert.equal(second.value.status, "queued");
  }

  const queuedStatus = getSharePointDownloadStatus();
  assert.equal(queuedStatus.inFlight, true);
  assert.equal(queuedStatus.queued.length, 1);
  // The shared status shape (domain/sharepoint-download-status.ts) carries the
  // richer fields the client used to drop in its lossy re-declaration: the
  // in-flight registry id, and per-job queueId + createdAt. Pin them so a future
  // lossy narrowing fails here.
  assert.equal(queuedStatus.inFlightId, "onboarding");
  assert.ok(queuedStatus.current);
  assert.equal(queuedStatus.current?.id, "onboarding");
  assert.match(queuedStatus.current?.queueId ?? "", /^spq-\d+$/);
  assert.match(queuedStatus.current?.createdAt ?? "", /^\d{4}-\d{2}-\d{2}T/);
  const queuedJob = queuedStatus.queued[0];
  assert.ok(queuedJob);
  assert.match(queuedJob?.queueId ?? "", /^spq-\d+$/);
  assert.match(queuedJob?.createdAt ?? "", /^\d{4}-\d{2}-\d{2}T/);

  // Drain both queued runs so the module lock clears for any subsequent tests.
  await first;
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.deepEqual(started, ["onboarding", "onboarding"]);
  assert.equal(getSharePointDownloadStatus().inFlight, false);
});

test("requestSharePointDownload: wait mode joins the current queued/running job", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "sp-wait-"));
  t.onTestFinished(() => rmSync(tmp, { recursive: true, force: true }));

  const { requestSharePointDownload, getSharePointDownloadStatus, _resetInFlightForTests } =
    await import("@hr-automation/workflows/sharepoint-download/handler");
  _resetInFlightForTests();

  const started: string[] = [];
  const runner = (async (_wf, input) => {
    started.push((input as { id: string }).id);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }) as typeof import("@hr-automation/runtime/kernel/workflow").runWorkflow;

  const first = requestSharePointDownload(
    { id: "onboarding", mode: "fresh" },
    {
      outDir: tmp,
      getEnv: () => "https://example.com/file.xlsx",
      runWorkflowFn: runner,
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  const waiter = requestSharePointDownload(
    { id: "onboarding", mode: "wait" },
    {
      outDir: tmp,
      getEnv: () => "https://example.com/file.xlsx",
      runWorkflowFn: runner,
    },
  );

  assert.equal(getSharePointDownloadStatus().inFlight, true);
  await Promise.all([first, waiter]);
  assert.deepEqual(started, ["onboarding"]);
});

test("buildSharePointListHandler: maps registry + configured flag", async () => {
  const { buildSharePointListHandler } = await import(
    "@hr-automation/workflows/sharepoint-download/handler"
  );
  const setList = buildSharePointListHandler({
    getEnv: (name) => (name === "ONBOARDING_ROSTER_URL" ? "https://x" : undefined),
  });
  const unsetList = buildSharePointListHandler({ getEnv: () => undefined });
  const setRows = setList();
  const unsetRows = unsetList();
  assert.ok(setRows.length > 0);
  assert.equal(setRows[0].id, "onboarding");
  assert.equal(setRows[0].configured, true);
  assert.equal(unsetRows[0].configured, false);
});

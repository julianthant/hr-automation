---
name: custom-hr-e2e-test
description: Verify the HR dashboard offline with synthetic data across the UI, HTTP backend and tracker. Use for dashboard E2E, queue updates, cancel scope, worker leases or retry regressions. Excludes operator jobs and live HR checks.
---

# Verify the dashboard offline

Use PowerShell at the repository root with the [Windows prerequisites](../../../AGENTS.md#windows-setup) and a clean process environment. Use [offline fixtures](../../../docs/engineering/workspaces.md#offline-test-data). Keep credentials, private files, operator profiles, existing tracker data and real HR documents out of the check. Use a checkout without environment files that Vite could load. Leave screenshot overrides unset.

Never start the operator server, connect to an existing session, dispatch jobs or call external services. A dry run can still edit a draft. [Stub mode](../../../packages/workflows/src/e2e/stub-workflows.ts) returns the real handler for unsupported workflows.

## Choose one focused check

The default below checks dashboard subscriptions, in-process HTTP routes and tracker storage. It sets fresh roots before imports. The tests also own and close their individual temporary databases. Run in a dedicated shell and keep cleanup in `finally`.

```powershell
$parent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
$run = Join-Path $parent ("hr-check-" + [guid]::NewGuid().ToString("N"))
$tracker = $env:HRAUTO_TRACKER_DIR
$profileRoot = $env:HRAUTO_DESKTOP_DATA
New-Item -ItemType Directory -Path $run -ErrorAction Stop | Out-Null
try {
    $env:HRAUTO_DESKTOP_DATA = $run
    $env:HRAUTO_TRACKER_DIR = (New-Item -ItemType Directory -Path (Join-Path $run "tracker") -ErrorAction Stop).FullName
    npx.cmd vitest run --project unit tests/unit/dashboard/use-entries.test.ts tests/unit/tracker/dashboard-hono.test.ts tests/unit/tracker/workspace.test.ts
    if ($LASTEXITCODE) { throw "Synthetic check failed" }
} finally {
    $env:HRAUTO_TRACKER_DIR = $tracker
    $env:HRAUTO_DESKTOP_DATA = $profileRoot
    $owned = Get-Item -LiteralPath $run -ErrorAction Stop
    if ($owned.FullName -ne $run -or ($owned.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Check cleanup path" }
    Remove-Item -LiteralPath $owned.FullName -Recurse -ErrorAction Stop
}
```

- **Queue refresh** — Check that an empty snapshot settles loading, reconnect replaces the snapshot and stale deliveries cannot change a new date. Check HTTP history against seeded rows and confirm replacing the projection invalidates old reads. See [HTTP composition](../../../docs/engineering/workspaces.md#dashboard-http-boundary) and [tracker storage](../../../docs/engineering/workspaces.md#tracker-storage).
- **Launch or rerun** — Substitute the first command below inside the same block. Verify planning does not dispatch, a double start consumes one token and a rerun preserves the original input and lineage. These fixtures mock dispatch or worker contact and prevent daemon startup.
- **Cancellation or worker ownership** — Substitute the second command. Check queued, running, OCR discard and operation-tree targets. Verify queued child cancellation, lease renewal, stale-worker rejection and retry with a new attempt. These tests cannot establish browser cancellation or actual worker reuse.

```powershell
npx.cmd vitest run --project unit tests/unit/dashboard/run-launch.test.ts tests/unit/dashboard/run-launch-queue.test.ts
npx.cmd vitest run --project unit tests/unit/dashboard/row-cancel-request.test.ts tests/unit/dashboard/operation-cancel-tree.test.ts tests/unit/core/task-store.test.ts
```

For a narrower issue, select the relevant files only. For daemon timing, use the [serial harness guidance](../../../tests/AGENTS.md#isolation-and-timing) when in scope. Keep it separate from parallel tests.

## Browser verification at the agreed checkpoint

Follow the [root cadence](../../../AGENTS.md#verification). Only when browser verification is due, use a current dashboard build and installed Playwright Chromium. Substitute `node --import tsx windows/check-dashboard.mjs --integrated` in the block above. If prerequisites are missing or broader checks are deferred, report browser coverage as pending.

The [browser check](../../../windows/check-dashboard.mjs) binds an ephemeral loopback port, seeds 250 terminal rows and logs, rebuilds the projection and uses a fresh browser and in-memory account vault. Check windowed scrolling, row details and logs, masked input, persistence after reload and the deliberately intercepted upload. Preserve its request restrictions and cleanup. Stop on unexpected requests or isolation failure. Never clear shared storage or kill processes by port.

Report the case, expected and observed behavior, commands, cleanup and gaps. For UI findings correlate the same synthetic workflow, date and run with the seeded data or API response. Record workarounds as findings. Keep a failed check distinct from an untested scenario and from an empty queue. Use the [sample requests](evals/evals.json) to check scope.

# Workflow runtime

Keep the kernel, queue, task control, recovery and scheduling generic. [Worker startup](../../apps/worker/src/main.ts) selects the daemon. [Workflow registration](../workflows/src/registration.ts) supplies setup checks, daemon capability lookup, in-process delegation and the concrete browser session. Depend on the [session interface](src/kernel/session.ts) here.

- Build execution contexts with `makeCtx` and tracker options with `buildTrackerOpts`. Share one registered controller per run across browser calls, the stepper and signal-only waits.
- Claim only queued daemon workflow items. Commit queue changes before waking workers. Renew the active claim with the heartbeat. Check worker ID, attempt and claim generation on terminal writes and requeues. Keep the run registered until its transition is confirmed.
- Route cancellation through [runRegistry](src/run-registry.ts). [Forced shutdown](src/daemon/shutdown.ts) must abort the active signal and wake parked work even when no browser is open. Keep drain, reassignment, failure and user cancellation distinct. Close only owned sessions and processes.
- [Retry](src/task-store/retry.ts) reuses the task and original input with a fresh attempt and run ID. Preserve lineage and the frozen trace ID. Wake workers for requeued tasks without inserting duplicates.
- Release parents after child settlement. Leave failed continuations pending. Recheck task, run and attempt ownership inside the recovery transaction before recording an orphan.

See [runtime ownership and tests](../../docs/engineering/workspaces.md#workflow-runtime). Exercise lease races in [task-store tests](../../tests/unit/core/task-store.test.ts) and shutdown in the serial [worker signals test](../../tests/integration/worker-signals.test.ts).

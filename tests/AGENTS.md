# Tests

Use Vitest with `node:assert/strict`. Group cases by owner. Assert independent expected values and observable outcomes, including failures. Use `expectTypeOf` on public signatures for type constraints and test runtime rejection separately.

## Select a focused check

From the repository root, pass paths to the appropriate [Vitest project](../vitest.config.ts).

- Run unit files in isolated forks, for example `npx.cmd vitest run --project unit tests/unit/tracker/workspace.test.ts`.
- Run delegation, integration and cross-process JSONL recovery files separately from parallel work, for example `npx.cmd vitest run --project serial --no-file-parallelism tests/integration/worker-signals.test.ts`. Keep file patterns on each project because inherited include arrays concatenate.
- Live checks use [a separate configuration](../vitest.live.config.ts) and real authentication. Keep `npm.cmd run test:live` opt-in and outside offline verification. Follow the [root operating boundaries](../AGENTS.md#operating-boundaries).

## Isolation and timing

- Use [offline fixtures](../docs/engineering/workspaces.md#offline-test-data), invented identities and fresh temporary tracker and profile directories. Register cleanup before dispatch. Never recursively clear shared screenshots or tracker storage.
- Restore spies, timers and environment changes. After `vi.resetModules()`, re-import related singletons together. Keep the [stderr audit](log-audit.ts) active and assert expected errors.
- Use real timers for daemon tests. With the [delegation harness](delegation/_runtime/runtime.ts), hold stages before enqueue, wait for [structured events](../docs/engineering/structured-log-events.md) by run ID and step, then cancel or release. Await terminal events and cleanup. Use [row snapshots](delegation/_runtime/snapshot-row.ts) to observe the actual projection.

Lint changed tests with `npx.cmd eslint tests/unit/tracker/workspace.test.ts --max-warnings 0`, substituting the affected paths. All tests must pass with zero errors and warnings. The [root checks](../AGENTS.md#verification) also retain the historical fingerprint ratchet. Register new architecture tests in the [guard inventory](../docs/rebuild/guard-inventory.json) and preserve frozen hashes.

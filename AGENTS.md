# HR Automation

This local Windows app coordinates HR workflows across several web systems. The dashboard is the operator's entry point. Changes can affect real records, browser sessions and documents.

## Start here

- Check `git status --short --branch` and `git worktree list`. Preserve work owned by other sessions. Stage only files for the current task. Avoid repository-wide cleanup and formatting.
- Read the nearest `AGENTS.md` for the area you edit. More local instructions take precedence within that directory. Follow explicit user instructions.
- Consult the [engineering conventions](docs/engineering/codebase-conventions.md) and [documentation index](docs/README.md). Use the [frontend map](docs/engineering/frontend-map.md) for all visual changes.
- Use the Node version in `.nvmrc`. Run `npm ci` for a fresh checkout and `npm run setup` for local environment checks. Use `npm.cmd` in PowerShell if script execution is restricted.
- Keep personal setup outside Git. Do not print or commit operator settings, secrets, private values, browser profiles, tracker contents, HR documents or real employee screenshots.

## Run and verify

| Goal | Command |
| --- | --- |
| Local dashboard and backend | `npm run dashboard` |
| Frontend development server only | `npm run dev:dashboard` |
| Changed unit tests during development | `npm run test:changed` |
| Check pending source changes | `npm run check:architecture` |
| Backend and dashboard types | `npm run typecheck:all` |
| Unit and serial tests | `npm test` |
| Architecture suite | `npm run test:architecture` |
| New test lint violations | `npm run lint:legacy-tests-ratchet` |
| Dashboard and desktop server builds | `npm run build:dashboard` and `npm run build:desktop-server` |
| Build the Windows app without installing | `npm run build:desktop` |
| Measure the synthetic queue after building | `npm run bench:queue` |
| Isolated browser integration | `node --import tsx windows/check-dashboard.mjs --integrated` |

Run the full default test command and the architecture suite before committing. Check changed types, lint and builds. Run the browser integration for UI or local API changes with synthetic fixtures. Report failures, skipped checks and any effects on operating data. Fetch full Git history for architecture checks.

## Boundaries

- Follow the [workspace boundaries](docs/engineering/workspaces.md) for the Windows host, worker and shared packages.
- Start workflows through the dashboard. Keep queue control, scheduling and kernel execution in `packages/runtime` and worker startup in `apps/worker`. Bind the workflow catalog, setup and concrete session in `packages/workflows`. Keep workflow-specific actions in `packages/operations`, system drivers in `packages/systems/src` and definitions in `packages/workflows/src/definitions`. Put independent domain rules in `packages/domain` and shared I/O in `packages/services`, `packages/browser` or `packages/platform`.
- Put shared code outside a single workflow once a second area uses it. Use named exports and structured logging. Surface unexpected failures. A failed lookup must remain distinguishable from a verified empty result.
- Keep row shape, parent scope and subject kind independent. Preserve run IDs, trace IDs and exact attempt ownership through retries. Route cancellation through the existing control paths. Check cancellation before irreversible steps.
- For selector work run `npm run selector:search "<intent>"`. Verify against the actual system, use the selector registry and regenerate with `npm run selectors:catalog`. Keep verification evidence in tests or maintained documentation.
- Follow the [source limits](docs/engineering/codebase-conventions.md#change-limits). Do not add code comments or application-owned `useEffect`. Explain decisions in a guide or focused test. Do not add lesson files or nested Claude instructions.
- Use Vitest with `node:assert/strict`. Cover observable outcomes with independent expectations. No parity tests or focused suites. Keep real-time daemon tests serial. Register new architecture tests in [the guard inventory](docs/rebuild/guard-inventory.json).

## Verification and data safety

Use temporary tracker roots for automated checks. Set `HRAUTO_TRACKER_DIR` before loading the app for an isolated run. Keep test output out of the operator's tracker. Stop only processes started for the check.

Live verification is separate from the default suite. Existing standing authorization covers selector inspection, login smoke checks and live dry runs. Keep workflow verification in dry-run mode. Do not submit changes to HR systems or finalize a record during verification. Use synthetic data for screenshots, examples and repository fixtures.

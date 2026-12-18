# HR Automation

This Windows app runs HR workflows from the dashboard. Changes can affect real records, browser sessions and documents.

- Apply this guide and the guides along the path to each edit. The nearest `AGENTS.md` takes precedence in its subtree. Explicit user instructions take priority.
- Find [local guides](docs/engineering/repository-plan.md#2-replace-the-instruction-tree-and-retire-lessons) by owner. Keep detailed references in [maintained docs](docs/README.md) and visual decisions in the [frontend map](docs/engineering/frontend-map.md). Do not add lesson files or nested Claude guides.

## Shared working tree

- Check `git worktree list` and keep a starting snapshot from `git status --short --branch`. Compare it before multi-file changes and commits. Treat unexplained staged, unstaged and untracked changes as another editor's work. Leave them in place, including when a check fails. Never stash, clean, reset or overwrite them.
- Limit fixes, formatting and renames to explicit task paths. Report unrelated failures and preserve their tests. After moves or retirements, search for old names and paths and check affected entry points, exports and callers.
- Stage with `git add -- <paths>` or `git add -p -- <path>` for mixed edits. Review the whole `git diff --cached`. Keep others' staging intact and resolve any inseparable overlap with the owner before committing.
- Before relying on another worker's changes, compare `git log --oneline <base>..<tip>` and `git diff --stat <base>..<tip>` with the assignment. Investigate unexpected files and deletions, especially tests and public exports.

## Windows setup

Run commands in PowerShell at the repository root. Use x64 Node from [.nvmrc](.nvmrc) and `npm.cmd ci` for a fresh checkout. Use `npx.cmd playwright install chromium` for browser work. See [Windows development](windows/README.md#checkout-based-development) for host prerequisites.

- With local configuration and an untracked `.env` in place, run `npm.cmd run setup` for environment checks and `npm.cmd run dashboard` for the operator server.
- Use `npm.cmd run dev:dashboard` for Vite alone. Offline tests use synthetic values and need no private files.

## Operating boundaries

- Never print or commit credentials, private values, operator settings, browser profiles, tracker contents, HR documents or employee screenshots. Use synthetic examples, fixtures and captures.
- For automated checks use fresh temporary storage. Set `HRAUTO_TRACKER_DIR` before loading the app. Clean up only files and processes created by the check.
- Keep repository verification offline. Standing authorization covers selector inspection, login smoke checks and live dry runs separately. Keep workflow verification in dry-run mode and check the actual write gates first. Never submit changes to HR systems or finalize records during verification.

## Code and ownership

- Follow [workspace boundaries](docs/engineering/workspaces.md). Keep the Windows host, dashboard, HTTP server and worker entry points in their own apps. Import through public package exports and declare dependencies in the consumer. Keep the graph acyclic.
- Put pure rules in domain and portable schemas in contracts. Use platform for OS access, browser for sessions and services for shared I/O. Start workflows through the dashboard. Keep authorization, planning, approval and retry decisions on the server through operations.
- Follow the [source limits](docs/engineering/codebase-conventions.md#change-limits). Use named exports and `.js` on relative TypeScript imports. Keep changed code free of comments and suppression directives. Explain decisions in docs or tests.
- Application code must have zero `useEffect` calls, imports, aliases or re-exports, including demos and wrappers. Installed library internals are allowed. Use derived state, actions, keys and stable subscriptions.
- Use structured logging. Surface unexpected failures. A failed lookup must remain distinguishable from a verified empty result. Preserve cancellation through long waits and check it before irreversible actions.
- Test observable behavior against independent expectations. No parity tests or `.only`. Cover fixes with regression tests and record any live-only gap.

## Verification

For each substep run focused checks for the affected paths. Use [specific test files](tests/AGENTS.md#select-a-focused-check) or `npm.cmd run test:changed` for affected unit tests. Select tests that read files or load modules dynamically by path. Keep the [staged checks](docs/engineering/codebase-conventions.md#staged-safeguards) on every commit. They run after staging, so keep secrets, private data and generated files out of edits from the start.

Run full verification once at the end of each numbered step. Use full Git history for architecture checks. Keep CI enabled and report failures and skipped checks.

| Check | Commands from the root |
| --- | --- |
| Source and types | `npm.cmd run check:architecture`, `npm.cmd run typecheck:all`, `npm.cmd run lint` |
| Tests and architecture, in sequence | `npm.cmd test`, then `npm.cmd run test:architecture` |
| Strict test lint and frozen baseline | `npm.cmd run lint:tests`, `npm.cmd run lint:legacy-tests-ratchet` |
| Worker and desktop builds | `npm.cmd run worker:validate`, `npm.cmd run build:desktop-server`, `node dist/desktop/worker.mjs --validate`, `npm.cmd run build:desktop` |
| Synthetic browser integration after the dashboard build | `node --import tsx windows/check-dashboard.mjs --integrated` |

`npm.cmd run build:desktop` includes the dashboard. Use `npm.cmd run build:dashboard` for the dashboard alone. Follow [staging and relocation](docs/engineering/workspaces.md#staged-windows-folder) for packaged changes.

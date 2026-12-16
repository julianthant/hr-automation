# HR Automation repository plan

Start with the architecture work already on `feature/architecture-rules`. Keep each subsequent step independently reviewable. Use a clean branch from the tested development tip for each change. Keep production and release tags unchanged.

## 1. Establish the code rules

- [x] Add the [size budgets and source rules](codebase-conventions.md#change-limits) for new and modified code. Keep the fast local check, staged check and architecture tests aligned.
- [x] Split capture geometry out of the browser session and person matching out of the UCPath transaction driver. Keep callers and behavior covered.
- [x] Remove the local calendar effect. Enforce library ownership at the dependency boundary. A local wrapper is application code.
- [ ] Migrate remaining effects by behavior. Start with derived state and actions, then subscriptions, then browser resources. Verify cleanup on unmount, navigation, retry and cancellation. Do not replace an effect with a renamed wrapper.
- [ ] Move existing rationale into focused tests or documentation. Replace directive-driven checks before deleting their markers, including selector exceptions, type-error tests and compiler directives. Block new comments in the meantime.

Check with `npm run check:architecture`, `npm run typecheck:all`, `npm run test:architecture`, `npm test`, the test lint check, the dashboard build and the isolated browser test. Use synthetic records. Never start live workflows to validate repository cleanup.

## 2. Replace the instruction tree and retire lessons

- [x] Rewrite the root guide, make the root Claude file a pointer and add a dashboard guide.
- [ ] Consolidate the remaining module guides and retire lesson tooling together.

Follow [AGENTS.md](https://agents.md/). Keep setup, commands, conventions, privacy, testing and contribution rules at the root. Place a narrower file only where the directory has a different contract. The nearest guide takes precedence within its scope. Keep one root `CLAUDE.md` with a link to `AGENTS.md`.

| Guide | Owns |
| --- | --- |
| `AGENTS.md` | Setup, common commands, operating boundaries, Git etiquette, required checks and links to the docs |
| `src/core/AGENTS.md` | Session ownership, worker shutdown, queue claims and cancellation |
| `src/dashboard/AGENTS.md` | Frontend map, app state, browser boundary, accessibility and isolated preview |
| `src/systems/AGENTS.md` | Selector registry, verification evidence, site adapters and login boundaries |
| `src/tracker/AGENTS.md` | Tracker roots, persistence, route contracts and sensitive data |
| `src/workflows/AGENTS.md` | Workflow registration, input validation, dry runs and write boundaries |
| `tests/AGENTS.md` | Fixtures, isolation, serial tests, timing and opt-in live checks |

Fold the existing demo guide's synthetic-only restriction into the dashboard guide. Move durable system and workflow facts to the relevant reference pages. Do not copy dated troubleshooting journals. Preserve useful constraints with tests where practical.

Remove the lesson parser, CLI search results and ranking fixtures together. Keep selector search and catalog generation working for all nine systems. Retire the lesson-format test explicitly. Record approved document removals in the preservation guard without rewriting historic hashes. Remove all ten lesson files and 49 nested Claude guides. Replace obsolete directions in active tools, generated indexes, guard messages and guides.

**Done when** a clean checkout finds one Claude pointer, zero lesson stores, no active lesson-dependent tooling and no instructions telling agents to recreate these files.

## 3. Consolidate agent tools

Keep `.agents/` as the sole directory for agent-specific tooling. Keep Git hooks in `.githooks/` and CI in `.github/`. The current `.codex/` hooks and agent use absolute paths for a different machine. Port their useful secret and artifact checks to repository-relative tooling, test with synthetic fixtures and then retire the old configuration. Leave global user settings alone.

| Current skill | Decision | Reason |
| --- | --- | --- |
| `custom-hr-e2e-test` | Keep and rewrite | An isolated dashboard and tracker are valuable. Remove the dependency on a personal skill directory and default to synthetic data. |
| `custom-hr-selector-map` | Keep and rewrite | Registry discovery and verification are repeatable. Replace comment and lesson instructions with structured evidence. |
| `custom-hr-workflow-scaffold` | Keep and shorten | Registration, input schemas, queue wiring and cancellation span multiple modules. Link to shared references. |
| `custom-hr-dashboard-consistency` | Fold into frontend map | The design rules belong beside the components. Remove the dependency on a global audit skill. |
| `custom-hr-tree-guard` | Fold into root guide | Checking ownership and staging only intended files applies to all work. |
| `custom-hr-dashboard-run` | Move to an operations guide | Starting jobs, retries and cancellation affect real runs. Keep the local command reference explicit. |
| `custom-hr-crm-check` | Move to an operator guide | Live CRM checks need a deliberate operator request and handling rules for private records. |
| `custom-hr-eid-extract` | Move to an operator guide | Document the supported workflow and its output contract without embedding HR records. |
| `custom-hr-lesson` and `custom-hr-lesson-audit` | Retire | Both maintain the retired lesson format. |

**Done when** the three retained skills work without another user's home directory, every referenced command exists and the staged-data guard still catches sensitive fixtures.

## 4. Make the frontend map authoritative

- [x] Inventory the dashboard TSX files and design owners in the [frontend map](frontend-map.md). Separate production surfaces from demo and editor code.
- [x] Link the map from the dashboard instructions and documentation index.
- [ ] Move any remaining visual checks into the map and retire competing design instructions.
- [x] Check the map against tracked and visible untracked TSX files in the architecture suite.
- [ ] Review keyboard navigation, light and dark mode, dense queues, narrow windows and empty/error states with synthetic data.

## 5. Separate private outputs from inputs

Prefer one ignored `outputs/` root in the operator's writable data location. Use per-workflow subfolders. Honor existing configured destinations first. Resolve paths consistently for the desktop app, CLI and daemon regardless of launch directory. Keep files outside packaged application assets and source control.

| Material | Default for new files | Migration constraint |
| --- | --- | --- |
| CRM document folders and ZIPs | `outputs/crm-doc-download/` | Preserve date folders, batch grouping and temporary staging. Keep old `data/onboarding/` paths readable. |
| Reports and general downloads | `outputs/reports/` and `outputs/downloads/` | Trace downstream consumers before switching defaults. Keep the existing I-9 tracker workbook path until explicitly migrated. |
| Operator-supplied rosters and documents | Existing configured paths, `data/rosters/` and `data/documents/` | Preserve file pickers and existing references. Keep synthetic test fixtures separate. |
| Internal runtime state | Existing tracker and credential stores | Never put authentication data, logs, screenshots or databases into operator export folders. |

**Input decision.** Keep the current input locations. Introduce an optional inbox only for a concrete folder-based import workflow with validation, duplicate detection and an explicit processing action. An upload picker already provides a clear source for ordinary runs.

**Done when** synthetic exports work on Windows with spaces in paths, settings overrides win, retries find earlier artifacts, missing permissions produce an actionable error, and Git ignores new outputs. Never relocate or overwrite existing HR documents as part of this change.

## 6. Rebuild the human documentation

Use [Relay's README](https://github.com/julianthant/hr-relay/blob/development/README.md) as the editorial reference. Explain who uses the app, include a synthetic dashboard image, list verified workflow capabilities and limitations, describe local execution and data handling, then provide Windows setup, development commands and documentation links. Verify every status against this repository.

- `docs/README.md` links to maintained material and distinguishes archived design work.
- `docs/guides/` covers installation, first run, operator tasks, outputs and troubleshooting.
- `docs/engineering/` owns architecture, source limits, tests and the single frontend map.
- `docs/reference/` owns workflow contracts, system-specific constraints, selectors and settings.
- `docs/images/` contains synthetic examples only. Preserve required rebuild manifests and historical design records at their existing paths until callers are updated.

**Done when** a new contributor can run the documented setup and offline checks, the local links resolve and the README contains no private configuration, real screenshots or unsupported feature claims.

## 7. Benchmark the dashboard

Use the same laptop, browser, power mode and synthetic dataset for each run. Measure cold and warm launch, idle CPU, memory after repeated navigation, search response, queue scrolling, log updates and notification latency. Include the existing 250-row fixture. Track typical and slow interactions separately. Use the measurements to choose the next change and repeat the same scenario after each improvement.

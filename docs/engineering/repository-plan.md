# HR Automation repository plan

Start with the architecture work already on `feature/architecture-rules`. Keep each subsequent step independently reviewable. Use a clean branch from the tested development tip for each change. Keep production and release tags unchanged.

## Implementation status

This table tracks work on the development branches. It does not describe what a release installer currently includes.

| Area | In place | Still open |
| --- | --- | --- |
| 1. Code rules | New code is checked for size, comments and application effects. The queue subscription uses an external store. | Migrate the remaining effects and replace legacy directives safely. |
| 2. Instructions | Root and dashboard guides and the root Claude pointer | Consolidate module guides and retire lesson files and tooling. |
| 3. Agent tools | Skill review and decisions | Migrate useful tools into `.agents` and remove obsolete configuration. |
| 4. Frontend map | Component inventory, ownership and automated coverage check | Retire competing guidance and finish reviewing empty and error states. |
| 5. Windows app | WebView2 startup, tray restore, [four app workspaces](workspaces.md), shared contracts, domain, platform, tracker storage, Node workflow runtime, browser sessions, operational services, system adapters, workflows and operator actions. The [unsigned local installer](../../windows/README.md#offline-installer) packages the staged x64 runtime and reusable Chromium with per-user maintenance. Optional first-run setup in General controls identity and future work files. [Optional offline migration](../../windows/migration.md) imports preferences and terminal history into an unused versioned profile. | Review distribution, sign and verify on clean machines. |
| 6. Documentation | Maintained index, conventions, workspace guide and Windows development instructions | Rewrite the main README and complete setup, operator and reference guides. |
| 7. Performance | Synthetic scrolling, idle renderer work, live queue processing, slow readers and cache expiry | Measure full process memory over repeated navigation, cold and warm launches, log and notification latency under load. |

## 1. Establish the code rules

- [x] Add the [size budgets and source rules](codebase-conventions.md#change-limits) for new and modified code. Keep the fast local check, staged check and architecture tests aligned.
- [x] Split capture geometry out of the browser session and person matching out of the UCPath transaction driver. Keep callers and behavior covered.
- [x] Remove the local calendar effect. Enforce library ownership at the dependency boundary. A local wrapper is application code.
- [x] Step 11A moved derived state, drafts, resets and actions into the owning state transitions. See the [effect inventory](#step-11a-dashboard-state).
- [x] Step 11B migrated subscriptions and listeners. See the [ownership and verification notes](#step-11b-dashboard-subscriptions).
- [x] Step 11C migrated requests and files. See [request ownership](#step-11c-dashboard-requests-and-files).
- [ ] Step 11D covers browser state, timing, notifications and host lifecycles. Verify cleanup on unmount, navigation, retry and cancellation.
- [ ] Move existing rationale into focused tests or documentation. Replace directive-driven checks before deleting their markers, including selector exceptions, type-error tests and compiler directives. Block new comments in the meantime.

Check with `npm run check:architecture`, `npm run typecheck:all`, `npm run test:architecture`, `npm test`, the test lint check, the dashboard build and the isolated browser test. Use synthetic records. Never start live workflows to validate repository cleanup.

### Step 11A dashboard state

Count local calls in TS and TSX under `apps/dashboard/src` with `rg -n 'useEffect\(' apps/dashboard/src -g '*.ts' -g '*.tsx'`. The starting revision is `14b38b1c`. The rule covers local wrappers, hooks, editor and demo code. Installed library internals stay with their vendors.

| Surface | Before | Removed | Remaining | Files before → after |
| --- | ---: | ---: | ---: | ---: |
| Dashboard outside the editor and demos | 65 | 21 | 44 | 28 → 25 |
| Workflow editor | 16 | 7 | 9 | 7 → 6 |
| Rebuild demo including local primitives | 39 | 19 | 20 | 14 → 9 |
| Total | 120 | 47 | 73 | 49 → 40 |

- **Dashboard** resolves merged bookmarks within the active queue scope and persists sort choices in the change handler. Saved notification preferences apply on a successful settings read. Drafts survive closing and reopening. A new source snapshot resets only its own edits. Each upload opens with a fresh form. Confirmed roster availability and an explicit user choice determine the source. Locked and OnBase form types derive from the workflow and document.
- **Run detail** keeps log filters separate from fullscreen state. Clearing a deep link preserves the selected tab. An unavailable tab or screenshot filter falls back once. The active preview owns OCR review state by session and attempt. Run deletion updates the prior history used by partial fetch failures. Late draft updates cannot write into a later visit to the same key.
- **Editor and demos** scope edits to the current data, keep manual graph positions and custom edges across projection changes and read the graph when generating a scaffold. Demo history owns the panel, row and tab together. Row changes clear only the relevant review, evidence, resolution and selection state. Launcher inputs start fresh while contract reloads persist.

### Step 11B dashboard subscriptions

The same count at `ee69b1d0` was 73 calls in 40 files. Count each file once per surface even when it retains another kind of effect.

| Surface | Before | Removed | Remaining | Files before → after |
| --- | ---: | ---: | ---: | ---: |
| Dashboard outside the editor and demos | 44 | 10 | 34 | 25 → 21 |
| Workflow editor | 9 | 1 | 8 | 6 → 6 |
| Rebuild demo including local primitives | 20 | 5 | 15 | 9 → 7 |
| Total | 73 | 16 | 57 | 40 → 34 |

- Three resource subscriptions share polling, cached values and failure state. Only enabled readers keep a poll alive. Visibility-gated polls cancel while hidden and read immediately on restore. Shared prefetch survives reader turnover. Forced cached refresh and module disposal invalidate older results.
- Sessions and history account for two calls. Sessions keep equal snapshots stable. History belongs to one topic, workflow, item, run and date. The first valid batch after a connection rebuild or retry replaces history. Subsequent deltas retain arrival order and the latest 5,000 rows per stream. A delayed run list cannot keep the previous selection subscribed.
- Four dashboard keyboard listeners and Duo focus refresh belong to the mounted controls. The demo moved three keyboard listeners and the floating panel’s outside press. The editor and demo use HeroUI for the two media queries.

#### Step 11B verification

On Windows with Node 26.1.0, 54 focused tests passed. The full run passed 5,034 unit and 34 serial tests, seven more than the 5,061 baseline. The separate architecture suite passed 188 tests. Both type projects, source lint, staged checks and the dashboard build passed. The test ratchet found no new or replaced diagnostics.

- The [isolated browser test](../../windows/check-dashboard.mjs) used 250 synthetic rows with distinct logs. It held a run list pending during keyboard selection and checked search focus, dialog scope, drawer pause and restore, and repeated lightbox navigation. The 2,500-row benchmark kept 20 rows mounted after scrolling.
- Additional temporary Chromium fixtures exercised dashboard unmount and reopen at 1366 × 768 dark and 1024 × 720 light, shared polling while hidden, rapid stream switches and both history limits. The demo checks covered its responsive rail, theme switch, search, launcher, floating panel dismissal and evidence keys. A synthetic editor graph exercised motion preference changes, lane focus, fit and media listener removal.
- A fresh relocated Windows stage returned to Live 242 ms after tray restore. All 254 app files and 308 browser files stayed unchanged. Checks used synthetic profiles and offline browser fixtures. No installation, live workflow or real account was involved.

### Step 11C dashboard requests and files

At `2aa3c992` the Step 11B inventory assigned 17 dashboard reads and three editor reads to Step 11C. The count uses the same command and scope as Step 11A.

| Surface | Before | Removed | Remaining | Files before → after |
| --- | ---: | ---: | ---: | ---: |
| Dashboard outside the editor and demos | 34 | 17 | 17 | 21 → 10 |
| Workflow editor | 8 | 3 | 5 | 6 → 3 |
| Rebuild demo including local primitives | 15 | 0 | 15 | 7 → 7 |
| Total | 57 | 20 | 37 | 34 → 20 |

The [read resource](../../apps/dashboard/src/components/hooks/read-resource.ts) holds one snapshot per subscribed request. A new visit to a previous key gets a fresh owner. The last reader cancels pending work and drops its snapshot. Retry invalidates the prior attempt, including work that ignores cancellation. [Shared caches](../../apps/dashboard/src/components/hooks/resource-factory.ts) keep confirmed values across picker visits.

| Migrated reads | Calls | Ownership |
| --- | ---: | --- |
| Startup | 3 | A validated registry response starts preflight and warms the roster and form caches. Retry belongs to the provider. Startup warnings use the failed check names as a session signature. |
| Account, inbox and search | 4 | Account status belongs to the mounted form. The inbox waits for pending writes and applies local read and dismissal choices over saved history. Failure totals and backfill belong to one date. Run search waits 250 ms and cancels on term or filter changes and close. |
| Launch and SharePoint list | 2 | The exact source and draft own the plan. A recheck hides the old token. Mounted download buttons share one list. Starting either operation still requires an action. |
| Upload | 5 | Page counts and duplicate checks belong to the selected files. Opening a picker revalidates its shared cache. A new SharePoint completion refreshes rosters. Validation cleanup leaves user-started multipart uploads alone. |
| Dependencies, runs and screenshots | 3 | One parent owns the one-second dependency poll. Failed polls keep prior details and mark the gate unknown. Merged runs retain failed members only within their original row and date. The first load prefers the primary, and a newly observed latest run advances selection. Evidence refreshes retain only the same workflow, item and run. |
| Editor | 3 | The list refreshes after successful save or revert. Presentation and design reads follow the selected workflow. Local design changes supersede pending reads. The optional Data Bank belongs to the mounted editor. |

#### Step 11C verification

On Windows with Node 26.1.0, 44 focused tests passed. The default suite passed 5,058 unit and 34 serial tests, 24 more than the 5,068 baseline. The separate architecture suite passed 188 tests. Both type projects, source lint, staged checks and the production dashboard build passed. The test lint ratchet reported zero new or replaced diagnostics.

- The [isolated browser check](../../windows/check-dashboard.mjs) exercised a 250-row queue, keyboard navigation and repeated searches with a delayed first response at 1024 × 720 light and 1366 × 768 dark. It replaced a PDF while its duplicate lookup was pending, verified the retry gate and intercepted the authenticated upload before OCR. The 2,500-row benchmark kept 20 rows mounted after scrolling.
- Temporary Chromium fixtures exercised registry and plan retries, repeat confirmation, a held two-page upload, cancellation on row and date switches, run advancement, dependency gating and screenshot refresh failure. The editor mounted twice per theme and switched workflows with a delayed design response.
- A fresh relocated stage returned to Live 116 ms after tray restore. All 254 app files and 308 Chromium files stayed unchanged. Checks used synthetic profiles and offline inputs without installing the app or running live workflows.

#### Step 11D handoff

The 37 calls below still need migration. Keep mixed calls together while the source guard compares whole calls. Installed libraries retain their own lifecycle code.

| Owner | Calls | Next check |
| --- | ---: | --- |
| Browser state and timing | 14 | Cover URL and title, drawer storage, resource interval, settings focus, log scroll, lightbox scroll, prep cursor, two OCR persistence and visibility calls and four PDF preview calls. Keep the page load signal paired with image completion and timeout so approval stays gated. Verify pending edits on page hide and rapid tab changes. |
| Dashboard notifications | 3 | Unknown workflow fallback and its warning still run together after registry load. Move both to registry resolution and navigation together to avoid missing or repeating the warning. Preserve status and browser-health edge detection without replaying historical notifications. |
| Editor | 5 | Two canvas calls own focus and fit. Keep the hotspot timer cancellable. The two dirty callbacks form a host lifecycle contract covering draft changes, callback replacement and clean unmount. Move them with the leave guard. |
| Demo timing | 5 | Cover the heartbeat, queue announcement timeout, shell entrance and focus, and search focus. |
| Demo overlays and log anchors | 10 | Cover five primitive calls for modal presence, animation, toast cleanup and focus. Test the log observer and two jumps after the target mounts, root row scrolling and scripted notification arrival once per tick. |

Later Step 11 work still includes directive replacements and comment cleanup. Keep the [Task 10J follow-up](workspaces.md#task-10j-verification) open for the 36 dependency findings and the installer fixture that exceeded the Windows path limit under a nested temporary root. Steps 11A through 11C leave dependencies and installation unchanged.

## 2. Replace the instruction tree and retire lessons

- [x] Rewrite the root guide, make the root Claude file a pointer and add a dashboard guide.
- [ ] Consolidate the remaining module guides and retire lesson tooling together.

Follow [AGENTS.md](https://agents.md/). Keep setup, commands, conventions, privacy, testing and contribution rules at the root. Place a narrower file only where the directory has a different contract. The nearest guide takes precedence within its scope. Keep one root `CLAUDE.md` with a link to `AGENTS.md`.

| Guide | Owns |
| --- | --- |
| `AGENTS.md` | Setup, common commands, operating boundaries, Git etiquette, required checks and links to the docs |
| [Workflow runtime](workspaces.md#workflow-runtime) | Session ownership, worker shutdown, queue claims and cancellation |
| `apps/dashboard/AGENTS.md` | Frontend map, app state, browser boundary, accessibility and isolated preview |
| `packages/systems/AGENTS.md` | Selector registry, verification evidence, site adapters and login boundaries |
| `packages/tracker/AGENTS.md` | Tracker roots, persistence, recovery and sensitive data |
| `packages/workflows/AGENTS.md` | Workflow registration, input validation, dry runs and write boundaries |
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

## 5. Separate the Windows application, operator profile and work files

### Launch experience

A cold launch immediately shows the native HR Automation logo and activity bar. Prepare WebView2 and the local service concurrently. Open the dashboard when the app shell renders. Restoring from the tray returns to the current dashboard without a second startup screen.

For the distributable build, let a new user reach the dashboard before configuration. Show one **Finish setup** action that opens the existing Settings dialog. General covers operator identity and a single workspace location with **Open folder** and **Change**. Account handles optional saved UCPath credentials and Duo setup through the official enrollment flow. Keep the dashboard usable if the user postpones setup. Before each workflow, check only its required configuration and link directly to missing settings.

### Windows storage contract

Use [Windows known folders](https://learn.microsoft.com/en-us/windows/win32/shell/knownfolderid) to resolve per-user locations. Do not infer them from the current directory, executable path or a developer checkout. One path resolver supplies the host, backend, CLI and worker processes. Keep benchmark, test and development profiles separate from production.

| Location | Contents | Lifetime |
| --- | --- | --- |
| `%LOCALAPPDATA%\Programs\HR Automation\` | Host, server, workers, runtime, dashboard and immutable assets | Installer replaces program files. The Downloads shortcut points here. |
| `%LOCALAPPDATA%\HR Automation\profile\` | Versioned settings, non-secret preferences and setup status | Per Windows account. Preserve through updates, repair and reinstall. |
| `%LOCALAPPDATA%\HR Automation\tracker\` | Run history, database, queued tasks, retry inputs and evidence | Durable operational state. Keep out of cloud-sync folders and cache cleanup. |
| `%LOCALAPPDATA%\HR Automation\browser\` | Separate WebView2 and workflow browser profiles | Keep writable and isolated by profile. Follow [WebView2 data guidance](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/user-data-folder). |
| `%LOCALAPPDATA%\HR Automation\cache\` and `logs\` | Rebuildable previews, temporary work and redacted diagnostics | Bound by age and size. Never clear active jobs or irreplaceable files. |
| Windows Credential Manager | Saved credentials using the existing native keyring | Per Windows user. Never put passwords into settings JSON, frontend storage, packages, logs or exports. |
| Operator workspace | User-selected HR file location with Inputs and Outputs | Preserve independent of updates and uninstall. Use an approved local folder by default. Offer a folder picker and direct access from the dashboard. |

The local workspace defaults to `%LOCALAPPDATA%\HR Automation\workspace\` until an approved location is selected. Avoid assuming Documents, Desktop or Downloads is private or unsynced. The app creates only the folders it needs.

```text
workspace/
  Inputs/
    Rosters/
    Documents/
  Outputs/
    CRM Documents/
    Reports/
    Downloads/
```

Inputs is optional. Keep the file picker and allow in-place selection. Do not copy every HR document, move originals or start work on folder changes. Retain only the private run snapshots needed for recovery. A file selected from outside the workspace remains in its original location. Give every completed export an **Open folder** action. Keep CRM date folders, batch grouping and archive names. Protect against same-name collisions and interrupted writes.

### Delivery order

- [x] Move the browser entry and Vite build to `apps/dashboard` and the dashboard command and desktop server build to `apps/server`. Preserve the CLI, Windows fallback build, operator authentication and tracker paths.
- [x] Move the dashboard listener, Hono routes, authentication and SSE delivery into `apps/server`. The [HTTP boundary](workspaces.md#dashboard-http-boundary) lists the tracker and workflow dependencies that remain.
- [x] Move [tracker storage](workspaces.md#tracker-storage), projection and history queries, notifications, files, preferences and maintenance to the Node tracker workspace. Share portable types and queue rules through contracts and domain. Keep workflow execution and recovery decisions in the runtime.
- [x] Share [typed workflow inputs](workspaces.md#typed-workflow-inputs) between the dashboard, planner and workers through contracts and domain.
- [x] Task 10D moved the [workflow runtime](workspaces.md#workflow-runtime), scheduling, daemon lifecycle and generic queue control into the Node workspace. The worker owns startup. Tracker owns projection reads.
- [x] Task 10E moved [browser sessions and operational services](workspaces.md#browser-sessions-and-operational-services) into Node workspaces, shared OCR and matching rules through contracts and domain and removed both server command imports from root source.
- [x] Task 10F moved the [nine system adapters](workspaces.md#system-adapters), shared drivers and login bindings into a Node workspace. Selector discovery and catalogs follow the registries. Domain owns the shared separation rules.
- [x] Task 10G moved the [workflow catalog and operations](workspaces.md#workflow-catalog-and-operations), OCR forms, scheduling bindings, retry, approval, planning and uploads. Worker startup uses the catalog export after profile initialization. The worker has no root import exception.
- [x] Retire phone Capture before Task 10H. The [preservation inventory](../../config/rebuild/legacy-preservation.json) records the authorized source and test retirements separately from the original paths and hashes. Local file uploads still use authenticated requests. Earlier files and tracker entries remain in place. The static server reserves the old link prefixes to return 404 and the audit log redacts stale tokens.
- [x] Task 10H moved the [dashboard](workspaces.md#browser-dependencies), [server composition](workspaces.md#dashboard-http-boundary), [editor and Data Bank](workspaces.md#editor-and-data-bank) into workspaces and removed the remaining app import exceptions. See the [handoff](workspaces.md#task-10h-handoff) for supplemental type and lint results.
- [x] Task 10I moved [the remaining entry points](workspaces.md#task-10i-handoff) to their owners and added tooling to the lint gate.
- [x] Task 10J passed the [clean checkout verification](workspaces.md#task-10j-verification) after pinning generated selector catalogs to LF on Windows. Task 10 is complete. Prebuilt distribution remains deferred to Step 18.
- [x] Remove private value injection and use synthetic browser and editor examples. Verify an isolated production build without the values table and cover forbidden imports in [build tests](../../tests/unit/dashboard/browser-build.test.ts).
- [x] Build the server and worker side by side. Use the built worker for desktop launches and delegation. [Exercise workflow imports](../../tests/unit/core/daemon/worker-launch.test.ts) outside the checkout without starting a daemon. See [worker launch behavior](workspaces.md#desktop-worker).
- [x] Stage an unsigned local x64 application with a pinned Node 26 runtime, explicit external modules, Windows bindings and a per-file inventory. Check WebView2 and verify dashboard connection, settings writes, tray restore and all worker imports after relocation with fresh synthetic storage. See [staging boundaries and size](workspaces.md#staged-windows-folder).
- [x] Prepare [versioned Chromium separately](../../windows/README.md#workflow-browser) for reuse across local builds. Start the relocated dashboard without the payload, reject missing, mismatched and incomplete assets at workflow launch, then exercise the packaged launcher on an offline page with isolated ephemeral and persistent profiles.
- [x] Clean release inputs for the staged folder. The [runtime inventory](desktop-inputs.md) covers feature-specific configuration, private files, credentials and source-only resources. Check required assets and prohibited material independently of the manifest and exercise synthetic canaries during relocation.
- [x] Initialize the per-user profile before server and worker settings resolution. Provide [explicit offline migration and recovery](../../windows/migration.md) with read-only discovery, verified backup, an inert history archive, empty live queue and rollback before launch. Preserve the original tracker, workbook, outputs and browser sessions. Require manual reconciliation for prior profiles or unresolved work.
- [x] Build a [local offline installer](../../windows/README.md#build-and-verify-locally) for x64 Windows. Check package integrity, per-user activation, browser reuse, maintenance and data preservation with redirected folders, a simulated uninstall registration and synthetic contents. Keep the checkout development installer separate.

1. **Host startup** — retain the loading screen and tray restore. Exercise recovery on a clean PC with missing WebView2, a failed navigation and an occupied port.
2. **Release build** — review browser provenance, updates and third-party notices, sign the packages and verify prerequisites on a clean PC. Keep browser revisions needed for rollback. Check the actual Downloads shortcut, registration, uninstall helper and second account separately. Extension enrollment, HR workflows and distribution remain untested.
3. **Profile lifecycle** — exercise migration and profile recovery on a second Windows account and validate upgrade and reinstall with the installer. Keep launch independent of migration.
4. **Settings and workspace** — implemented for the staged app. General saves [profile preferences and workspace paths](desktop-inputs.md). Choosing a local folder requires the native picker and a successful write check. Network locations are refused. Finish active jobs before switching. Earlier files and explicit destinations stay put. Recheck permissions on the deployment volume before live use.
5. **Lifecycle tests** — verify first launch, offline launch, a second Windows account, paths containing spaces and Unicode, recovery after a failed migration, upgrade, rollback and uninstall/reinstall. Check that no personal data ships in the package. Test with synthetic data only.

The Windows development launcher still needs its project checkout. The local installer follows the storage table and leaves migration to the operator.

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

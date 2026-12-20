# HR Automation repository plan

Start with the architecture work already on `feature/architecture-rules`. Keep each subsequent step independently reviewable. Use a clean branch from the tested development tip for each change. Keep production and release tags unchanged.

## Implementation status

This table tracks work on the development branches. It does not describe what a release installer currently includes.

| Area | In place | Still open |
| --- | --- | --- |
| 1. Code rules | Changed code is checked for size, comments and application effects. [Step 11E](#step-11e-source-comments-and-directives) replaced the directive consumers. The [dashboard type gate](#step-11f-dashboard-indexed-access) and [test lint gate](#step-11g-test-lint) are active. | The private-path hook protects the extension pending a separate decision. |
| 2. Instructions | [Step 12](#2-replace-the-instruction-tree-and-retire-lessons) consolidated seven guides, retired the former stores and tools, and verified the repository without root `src`. | Keep one root pointer. |
| 3. Agent tools | [Step 13A](#step-13a-retained-skills) checked three retained skills. [Step 13B](#step-13b-consolidation) retired five packages and moved their guidance. [Step 13C](#step-13c-staged-safeguards) consolidated the repository checks. | Keep the extension protected pending separate review. |
| 4. Frontend map | [Step 14A](#step-14a-component-and-design-review) traced production, editor and demo imports and consolidated design guidance. [Step 14B](#step-14b-dashboard-fixes) fixed the seven reviewed areas. | Complete 14C synthetic and keyboard verification and the full checkpoint. |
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
- [x] Step 11D moved the final 37 calls into navigation, event handlers, browser resources and component lifecycles. See [dashboard lifecycles](#step-11d-dashboard-lifecycles).
- [x] Step 11E replaced the selector and type directives, preserved the generated dashboard CSS and moved operating constraints into guides and tests.
- [x] Step 11F resolved the dashboard project’s indexed access diagnostics and enabled the check in its local configuration.
- [x] Step 11G cleared the legacy test lint findings and added a zero-warning test gate alongside the frozen ratchet. See the [Step 11 checkpoint](#end-of-step-11-verification).
- [ ] Resolve the [protected extension](#step-11e-source-comments-and-directives) separately under the private-data policy.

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

### Step 11D dashboard lifecycles

At `9602e2dd` the Step 11A inventory found 37 local calls across 20 files. The same scan now finds zero, including hooks, wrappers, the editor and demos. No new layout or insertion effects were added. The [source policy](../../scripts/architecture/source.ts) still rejects application-owned `useEffect` references. Installed library code and dependencies are unchanged.

| Owner | Calls removed | Behavior |
| --- | ---: | --- |
| Browser state and timing | 14 | Navigation writes the URL and counts running queue rows in the title. Drawer actions persist the preference. Active screenshot readers share one timer. Mounted fields, logs and thumbnails own focus and scrolling. Each review saves its edits and cursor independently on hide and detach. Each PDF source owns its image. Only a complete image with positive width proves a page, including at the 15-second deadline. Errors and detached images cannot unlock approval. |
| Notifications | 3 | Registry resolution and navigation warn when they replace an unknown workflow. The queue and browser streams establish a baseline on connection and report subsequent transitions. Healthy browsers rearm failure alerts. |
| Editor | 5 | Sidebar actions focus or fit the graph directly. The Queue row targets the graph node ID. A new value or detach cancels the previous hotspot animation. The editor reports dirty changes to its host, releases the previous callback on replacement and clears the leave guard on unmount. |
| Demo timing | 5 | One clock drives scripted arrivals. Queue motion belongs to the changing row. The workflow panel and search use mounted controls and dialog focus events. |
| Demo overlays and anchors | 10 | Mounted surfaces register modal presence and own toast expiry and focus. CSS handles entrances and reduced motion. Row selection reveals the item. Decision and failure actions mount the destination before focusing it. Detached anchors release their observers. |

#### Step 11D verification

On Windows with Node 26.1.0, 67 tests passed across nine focused suites. Both targeted source-policy checks passed for effect detection and the frontend map. The staged architecture and private-data guards passed. The dashboard build and [integrated Chromium check](../../windows/check-dashboard.mjs) passed, including a bad workflow bookmark and the launcher handoff to Settings. The [isolated lifecycle check](../../windows/check-dashboard-lifecycles.mjs) runs with `node windows/check-dashboard-lifecycles.mjs`. It used synthetic responses and rejected writes. Dark 1366 × 768 and reduced-motion light 1024 × 720 passed drawer and gallery keyboard checks, log scrolling, editor focus, fit, cancellation and dirty handoff, OCR hide and rapid switches, failed preview gating, demo overlay focus, animation, scripted alerts and both log jumps.

Both configured type projects and source lint passed before the change to focused verification. The test lint ratchet flagged two unsafe accesses in a new fixture. Both were removed and direct ESLint passed on the changed dashboard and test files. Full suites, the test lint ratchet and desktop staging await the end of Step 11 after 11G.

### Step 11E source comments and directives

At `f0539d4f`, the [source policy](../../scripts/architecture/inspect.ts) and Git hook list covered 1,550 tracked files, including hidden shell helpers. The final 1,551 include a new locator test helper. Count parser comment nodes, including embedded script and style comments, once per occurrence. The 17,625 removals leave only the extension.

| Area | Files with comments before → after | Comments before → after |
| --- | ---: | ---: |
| Dashboard including styles | 226 → 0 | 5,360 → 0 |
| Other apps | 2 → 0 | 15 → 0 |
| Packages | 195 → 0 | 6,178 → 0 |
| Tests | 379 → 0 | 5,626 → 0 |
| Tooling, configuration, scripts, Windows and hooks | 41 → 0 | 446 → 0 |
| Duo extension and previews | 10 → 10 | 278 → 278 |
| Total | 853 → 10 | 17,903 → 278 |

The [private-data hook](../../scripts/check-staged-private-data.mjs) rejected every staged path under `duo-autopilot/`. Its ten tracked source files remain unchanged, with 170 JS, 76 MJS and 32 HTML or embedded comments. Keep that path protected pending a separate decision. All ten C# files already had zero comments. Preserve the conditional compilation syntax, shebangs and literal comment examples in fixtures. Dependencies, external generators, historical hashes and audit records stayed unchanged. Only the nine first-party selector catalogs needed regeneration.

- [Selector evidence](workspaces.md#selector-evidence) retains all 489 summaries, 476 tagged entries and 429 indexed dates. The guards check 47 exact locator calls, including nested calls and existing login probes. None of the 40 source markers can grant an exception. Regeneration updates line links without asserting a new site inspection.
- Four negative type cases now assert the public types. Runtime tests still reject unknown presets, invalid workflow input and unknown settings. The 20 ESLint directives covered scoped edit defaults, mock globals, OCR responses and CLI output. The [dashboard guide](frontend-map.md#style-and-state-boundaries) describes the scoped baseline and eleven previously implicit Tailwind utilities. The [workspace guide](workspaces.md#write-and-retry-boundaries) records compatibility, retry, identity and write checks.
- Seventy-six legacy catch blocks now explicitly discard best-effort errors with the existing lint rule enabled. Three optional OCR fallback statements previously escaped the bare-default guard because of trailing text. The [guard](../../tests/unit/architecture/fail-loud-catch-default.test.ts) pins all four readers and their exact returns. The size checker identifies invoked functions independently of leading comments. Reintroducing historical comments or effects on changed files fails review.

#### Step 11E verification

Node 26.1.0 on Windows passed 198 focused Vitest cases in 25 files and 43 offline extension assertions. The selected cases include source policy against the adoption revision, preservation, coverage inventory, selector discovery, search and drift, OCR previews, workflow validation, settings, retries and ticket idempotency. Targeted TypeScript diagnostics were clean. In-memory invalid calls still produced TS2322 for preset and input, TS2345 for the step typo and TS2353 for the settings key. Scoped lint found only existing test fingerprints. Staged checks passed for each committed group.

The mechanical pass compared parsed trees, raw tokens and line-break boundaries, including templates, regexes and automatic semicolon insertion. All 131 affected TSX files also matched after JSX transformation. PostCSS syntax and token comparisons covered styles. The dashboard Tailwind compile produced identical CSS after making the utility list explicit. A five-render React probe checked edits, streamed refresh, reset and row changes. Shell helpers passed Bash syntax checks. Extension markup and embedded code passed candidate comparisons before restoration. Application `useEffect` remains at zero and existing layout effects stayed in place.

### Step 11F dashboard indexed access

TypeScript 5.9.3 reported 406 diagnostics in 58 files at `aa59c285`, seven more than the 399 recorded at Task 10H. Reproduce the count with `node node_modules/typescript/bin/tsc -p apps/dashboard/tsconfig.json --noEmit --noUncheckedIndexedAccess --pretty false`. Count each diagnostic once, including imported workspace source. The [dashboard project](../../apps/dashboard/tsconfig.json) now enables the flag. The base and other projects are unchanged.

| Source | Files with diagnostics before → after | Diagnostics before → after |
| --- | ---: | ---: |
| Dashboard features, app and Vite configuration | 21 → 0 | 83 → 0 |
| Workflow editor | 4 → 0 | 12 → 0 |
| Local demos and gallery | 24 → 0 | 291 → 0 |
| Imported contracts and domain | 9 → 0 | 20 → 0 |
| Total | 58 → 0 | 406 → 0 |

- Merged reads retain the member ID of each failed request. The selector follows the exact attempt and hides its controls for an absent explicit ID. Virtual rows skip stale positions. Logs still precede events at the same timestamp.
- OCR carries each ordinal with its original record. Missing or invalid source pages block approval even if the other previews loaded. The gate checks a known PDF length and accepts older records without that metadata when every required page has proof.
- Invalid step moves preserve the original order. Sequence edges follow the rendered nodes. The synthetic demo keeps missing signers unverified, refuses an empty version target and blocks a document batch with an invalid page count.

#### Step 11F verification and handoff

On Windows with Node 26.1.0, the explicit compiler check and `npm run typecheck:dashboard` both passed. The 55 focused Vitest files passed 570 tests, including 14 new cases covering [attempts and status keys](../../tests/unit/dashboard/run-selection.test.ts), [source proof](../../tests/unit/dashboard/ocr-preview-gate.test.ts), [step order](../../tests/unit/dashboard/workflow-graph/step-order.test.ts) and [demo references](../../tests/unit/dashboard/rebuild-demo-missing-entries.test.ts). The selection included merged reads, subscriptions, queue ordering, log merging, upload ownership, editor graphs, demo launch and archive behavior, shared parsers and synthetic Vite import rejection. Three additional source-policy cases passed for effects, the frontend map and browser boundaries. Changed-file ESLint passed on 66 TS and TSX files across the commit groups. The staged private-data and architecture guards passed. Application-owned `useEffect` remains at zero. The protected extension and private-data hook are unchanged.

Step 11F handed legacy test lint and the combined verification checkpoint to [Step 11G](#step-11g-test-lint).

### Step 11G test lint

At `1735f5ec`, `npm run lint:tests -- --format json --output-file <temporary-file>` checked 583 files and found 1,240 errors across 144 files with zero warnings. The [Task 10J count](workspaces.md#task-10j-verification) came from an earlier checkout. The [frozen baseline](../../config/rebuild/legacy-test-lint.json) still records 1,344 errors and two warnings across 514 files. All three counts describe different revisions.

| Risk | ESLint rules and starting counts | Errors before → after |
| --- | --- | ---: |
| Redundant assertions | `no-unnecessary-type-assertion` 550 | 550 → 0 |
| Unchecked fixtures and responses | `no-explicit-any` 129, `no-unsafe-member-access` 264, `no-unsafe-assignment` 101, `no-unsafe-return` 77, `no-unsafe-argument` 61, `no-unsafe-call` 20 | 652 → 0 |
| Async ownership and callbacks | `unbound-method` 5, `prefer-promise-reject-errors` 2, `no-floating-promises` 2, `await-thenable` 1 | 10 → 0 |
| Diagnostic text | `no-base-to-string` 8, `restrict-template-expressions` 2 | 10 → 0 |
| Unused or misleading state | `no-unused-vars` 13, `no-useless-assignment` 2, `prefer-const` 2, `no-this-alias` 1 | 18 → 0 |

[Test readers](../../tests/_utils/observed-events.ts) validate emitted JSONL and event batches before accessing fields. The tests still supply the expected names, IDs, states and errors independently. OCR callbacks use the tracker and preview types. Partial Playwright mocks exercise local behavior, including dismissal before both comment fields are filled. The topic tests await teardown. The SharePoint test waits for the injected workflow callback and registers cleanup before dispatch.

[CI](../../.github/workflows/test.yml) runs `npm run lint:tests` with a zero-warning limit and retains the [fingerprint ratchet](../../scripts/rebuild/legacy-test-lint-ratchet.ts). The [gate test](../../tests/unit/architecture/gate-coverage.test.ts) checks both commands. The direct check rejects even a restored historical violation. ESLint configuration, frozen fingerprints, coverage budgets, application code, the private-data guard and the protected extension are unchanged.

Focused checks included 111 tests around assertion removal, 223 around browser mocks and dashboard behavior, and 216 around OCR and workflows. The tracker and runtime run passed 360 cases before reporting a duplicate import in the daemon suite. After correction, all 88 cases in the six affected suites passed. The final scoped type, ESLint and gate checks passed. Counts overlap across retries.

#### End of Step 11 verification

The Windows checkpoint on Node 26.1.0 used code revision `46824ad1` for Steps 11A through 11G. `npm test` passed 5,087 unit tests in 544 files and 34 serial tests in 13 files. The subsequent standalone architecture run passed 191 tests in 33 files. Both configured type projects passed. The dashboard still enables `noUncheckedIndexedAccess` and the Step 11A scan found zero application-owned `useEffect` calls.

- **Lint and safeguards** passed on source and all 584 test files with zero errors and zero warnings. The legacy ratchet reported 1,346 removed diagnostics and zero new or replaced fingerprints. Both staged and working-tree architecture checks passed against `1735f5ec`. The private-data guard and its self-test passed. Each local commit also ran the staged hooks.
- **Browser behavior** passed with 250 synthetic rows in the [integrated check](../../windows/check-dashboard.mjs). The 2,500-row queue kept 20 rows mounted after scrolling. The [lifecycle check](../../windows/check-dashboard-lifecycles.mjs) covered the editor, demo, keyboard focus, scrolling, OCR review and failed preview gating at 1366 × 768 dark and 1024 × 720 light.
- **Builds and imports** passed for the dashboard, desktop server, worker and Windows host. CLI help ran without an environment file. The source and bundled workers validated all 15 workflow registrations.
- **Fresh relocation** used new app and Chromium staging folders and a separate synthetic Windows home. The relocated worker validated the same 15 imports. Migration, rollback, isolated settings, missing dependency rejection and offline ephemeral and persistent Chromium checks passed. The dashboard returned to Live 135 ms after tray restore. All 254 app files and 308 browser files stayed unchanged.

Step 12 owns instruction and lesson cleanup. Keep the 36 dependency findings and the installer fixture’s Windows path limit from [Task 10J](workspaces.md#task-10j-verification) open for separate review. Verification used synthetic records and offline browser fixtures. It excluded live workflows, real credentials, operator migration, installation, signing and distribution. Step 18 owns prebuilt distribution.

## 2. Replace the instruction tree and retire lessons

- [x] **12A** Consolidate the guides and retain the [root Claude pointer](../../CLAUDE.md).
- [x] **12B** Migrate durable references, retire the legacy instructions and lessons, and update their tooling and guards together.
- [x] **12C** Remove the empty root `src` tree and verify Step 12.

Follow [AGENTS.md guidance](https://agents.md/). Local guides cover only rules that differ within their subtree. The nearest guide takes precedence. Use [focused checks](../../AGENTS.md#verification) for each substep, keep staged guards on every commit and run full verification once at the end of each numbered step.

| Guide | Owns |
| --- | --- |
| [Root](../../AGENTS.md) | Setup, common commands, operating boundaries, Git etiquette and verification |
| [Dashboard](../../apps/dashboard/AGENTS.md) | Frontend map, app state, browser boundary, accessibility and synthetic preview |
| [Runtime](../../packages/runtime/AGENTS.md) | Session ownership, worker shutdown, queue claims and cancellation |
| [Systems](../../packages/systems/AGENTS.md) | Selector registry, verification evidence, site adapters and login boundaries |
| [Tracker](../../packages/tracker/AGENTS.md) | Tracker roots, persistence, recovery and sensitive data |
| [Workflows](../../packages/workflows/AGENTS.md) | Workflow registration, input validation, dry runs and write boundaries |
| [Tests](../../tests/AGENTS.md) | Fixtures, isolation, serial tests, timing and opt-in live checks |

**12A verification.** The dashboard guide now covers the development demo. Its former nested guide was an addition in [historical accounting](../../config/rebuild/legacy-change-accounting.json), outside the [frozen preservation inventory](../../config/rebuild/legacy-preservation.json). Both inventories and their hashes remain intact.

On Windows with Node 26.1.0, 61 selected tests passed across preservation, accounting, demo launch, frontend map coverage, cancellation, tracker storage, workflow boundaries and selector catalogs. Checks also passed for guide precedence, local links, npm script names and both staged guards.

**12B outcome.** The [system checks](workspaces.md#page-state-and-confirmation) and [workflow index](../workflow/README.md) now cover refresh, identity, selection, downloads, save and receipt checks. See [payroll](../workflow/payroll.md), [separations](../workflow/separations.md), [onboarding](../workflow/onboarding.md), [OCR approval and retry](../workflow/ocr.md#approval-and-retry-ownership) and [ticket reconciliation](../workflow/oath-upload.md#ticket-reconciliation). The hire duplicate probe can continue after a lookup error, and an unknown OnBase landing can be reported as imported. Verify uncertain outcomes before retrying. This migration changed neither behavior.

- Removed 48 nested Claude guides, including 13 under root `src`, and all ten lesson stores. The seven guides and the root pointer remain. Removed the parser, search results, ranking fixtures, format test and two lesson-only skills. Eight repository skills remain for Step 13.
- The [preservation manifest](../../config/rebuild/legacy-preservation.json) adds 51 original source paths (42 guides and nine system stores) and four original test paths (three guides and the format test) to the authorized retirements. This brings the totals to 78 source and 16 test retirements. The original inventories, hashes and [historical accounting](../../config/rebuild/legacy-change-accounting.json) are unchanged.
- Outside the frozen roots were the root lesson store and two skills. The three additional workflow guides belonged to Comp Update, Process EID and Salary Cost Transfer. Process EID was recorded as an addition under `src/workflows/process-eid`. The [instruction guard](../../tests/unit/architecture/instruction-tree.test.ts) checks the current tree and active references. The [workspace guard](../../tests/unit/architecture/workspaces.test.ts) rejects any Git-visible file under root `src`.

**12B verification.** On Windows with Node 26.1.0, 567 focused tests passed in 46 files. Selector generation and search cover 489 entries across nine systems. The two updated Data Bank fragments and their index entries matched regeneration. Checks covered changed-file lint, guide links and commands, active references, preservation, guard registration and staged safeguards. No live verification was performed.

#### End of Step 12 verification

The Windows x64 checkpoint started at `dff6e682` with Node 26.1.0, npm 11.13.0 and full Git history. The final guard fix is `66756e74`. The root `src` tree held 101 descendant directories. Git and a forced filesystem walk found no tracked, ignored, untracked or hidden files and no reparse points. Nonrecursive deletion removed 102 empty directories bottom-up, including the root. The directory remained absent after testing and building.

- **Instructions and history.** `git ls-tree -r --name-only HEAD` showed the seven guides above, one root Claude pointer, no lesson stores and no root `src` files. Checks covered 64 guide links, 18 npm command references, active tooling and the eight remaining skills. The frozen inventories, hashes, change accounting and historical handoffs remain intact. In-memory catalog generation and search agreed on 489 selectors in nine systems. `npm.cmd run selector:search -- "comp rate"` returned selector references.
- **Initial failures.** `npm.cmd test` passed 5,077 unit tests in a run of 544 files. Four tests failed and two suites failed to load, so the serial project did not start. The subsequent `npm.cmd run test:architecture` passed 185 tests in a run of 34 files with the same six failures. All six guards still required obsolete directories. The [shared scan](../../tests/unit/architecture/helpers/guard-files.ts) covers all four apps, packages and tooling. The data fallback check retains its ten current roots. A [regression test](../../tests/unit/architecture/workspaces.test.ts) checks TypeScript coverage for every workspace and the selector tool. Missing scan roots still fail and allowlists are unchanged.
- **Focused recovery.** `npx.cmd vitest run --project unit` with the eight changed test paths passed 20 tests. `npx.cmd vitest run --project serial --no-file-parallelism --reporter=dot` passed all 34 tests in 13 files. Then `npx.cmd vitest run --reporter=dot` with the 18 paths from `git grep -l 'helpers/guard-files' -- 'tests/unit/architecture/*.test.ts'` passed 63 tests, including the earlier 20. All failed and uncollected cases passed. These counts overlap. The full suites ran once.
- **Types and lint.** `npm.cmd run typecheck:all`, `npm.cmd run lint`, `npm.cmd run lint:tests` and `npm.cmd run lint:legacy-tests-ratchet` passed. The ratchet reported 1,346 removed diagnostics, zero new or replaced fingerprints and zero errors or warnings. After the fix, `npm.cmd run typecheck` and `npx.cmd eslint --max-warnings 0` on all nine edited TypeScript files passed.
- **Safeguards.** `npm.cmd run check:architecture`, `npm.cmd run check:architecture -- 41f52c80`, `npm.cmd run check:architecture -- --staged 41f52c80`, `node scripts/check-staged-private-data.mjs --self-test` and `node scripts/check-staged-private-data.mjs` passed. A temporary index with the pre-step base checked the cumulative Step 12 changes. Both commit hooks stayed enabled.
- **Builds and browser.** `npm.cmd run cli -- --help` reported the absent optional `.env` twice and continued. `npm.cmd run worker:validate`, `npm.cmd run build:dashboard`, `npm.cmd run build:desktop-server`, `node dist/desktop/worker.mjs --validate` and `npm.cmd run build:desktop` passed. Both workers loaded all 15 registrations. `node --import tsx windows/check-dashboard.mjs --integrated` passed with 250 synthetic rows and temporary storage.

No checkpoint checks remain skipped. Git reported automatic committer identity selection. Verification excluded live workflows, credentials, operator data, installation, signing and distribution. Keep the [existing follow-ups](workspaces.md#task-10j-verification) open. [Step 13](#3-consolidate-agent-tools) owns the remaining skill and hook migration.

## 3. Consolidate agent tools

Keep `.agents/` as the sole directory for agent-specific tooling. Keep Git hooks in `.githooks/` and CI in `.github/`. Use the [staged safeguards](codebase-conventions.md#staged-safeguards) from the repository root. Leave global user settings alone.

| Skill at the start of Step 13 | Decision | Purpose |
| --- | --- | --- |
| [`custom-hr-e2e-test`](../../.agents/skills/custom-hr-e2e-test/SKILL.md) | Retained | Isolate synthetic dashboard, HTTP and tracker checks. Keep browser verification at the agreed checkpoint. |
| [`custom-hr-selector-map`](../../.agents/skills/custom-hr-selector-map/SKILL.md) | Retained | Search nine registries and distinguish catalog checks from live evidence. |
| [`custom-hr-workflow-scaffold`](../../.agents/skills/custom-hr-workflow-scaffold/SKILL.md) | Retained | Trace schema, registration, queue and write decisions through their current owners. |
| `custom-hr-dashboard-consistency` | Retired into the [frontend map](frontend-map.md#compare-related-views) | Compare related views using the current renderers and shared controls. |
| `custom-hr-tree-guard` | Retired into the [root guide](../../AGENTS.md#shared-working-tree) | Preserve shared work and verify commit scope. |
| `custom-hr-dashboard-run` | Retired into [dashboard operations](../guides/dashboard-operations.md) | Separate live work, local commands and control scope from offline checks. |
| `custom-hr-crm-check` | Retired into [CRM offer stages](../guides/roster-checks.md#audit-crm-offer-stages) | Distinguish manual checks, verified absence and unresolved records. |
| `custom-hr-eid-extract` | Retired into [Process EID](../guides/roster-checks.md#look-up-ucpath-employee-ids) | Distinguish transaction lookup results from requested roster edits. |

**Done when** the three retained skills work without another user's home directory, every referenced command exists and the staged-data guard still catches sensitive fixtures.

### Step 13A retained skills

The three skills now use repository-relative links and PowerShell commands. Eight overlapping references were retired. Focused checks covered synthetic queue refresh, HTTP history, tracker replacement, mocked launch, cancellation, claim ownership, delegation and dry-run write gates. Selector search covered a hit and a miss. In-memory generation covered 489 selectors across nine systems without changing the catalogs. No live workflows or site checks ran.

### Step 13B consolidation

At `1bc4bce5` only the dashboard runner skill's own examples referenced the Bash helper. Its health probe, approval, cancellation and retry examples did not match the current server. The [local reference](../guides/dashboard-operations.md#local-powershell-reference) uses the existing dashboard, loopback requests and current contracts. No replacement executable or global skill is needed.

The five skill definitions and one helper were outside the frozen source and test inventories. Historical manifests, hashes, change accounting and session handoffs remain intact. The [instruction guard](../../tests/unit/architecture/instruction-tree.test.ts) now checks the three local skill packages and scans the operator guides and synthetic roster tool for stale references.

**Focused verification.** On Windows with Node 26.1.0, 506 selected tests passed across 37 files, including 249 tests from the retained skills. Checks covered the instruction and component inventories, queue presentation, launch and control contracts, CRM record checks and Process EID parsing and results. Local links, command targets, selector search, route references, mocked PowerShell requests and the staged safeguards passed. No live site, job, browser, build or full-suite verification ran in 13B.

### Step 13C staged safeguards

The retired editor configuration named another machine's paths. Before Write or Edit it used Bash and jq to deny artifact paths and request review of possible secrets in the proposed text. Despite its name the artifact hook had no size threshold. Without jq the path check denied edits and the secret check skipped them. Post-edit type feedback, an optional external design helper and a separate architecture agent depended on the editor. The [conventions](codebase-conventions.md#staged-safeguards) now point to current guards, both type projects and design review.

The [Git hook](../../.githooks/pre-commit) checks the index before commit from any editor. It cannot prevent a write or protect an unstaged buffer. It blocks staged artifacts, AWS IDs and secrets, GitHub, API and Slack tokens, private key headers, credential-bearing connection strings and quoted credentials alongside the existing private-data and architecture checks. An environment lookup cannot suppress a second literal. The [Git fixtures](../../tests/unit/scripts/check-staged-private-data.test.ts) exercise allow and reject cases, paths with spaces, renames, synthetic local matches and differing staged and working content. The hook and CI entry points remain unchanged.

### Step 13 checkpoint

On Windows x64 with Node 26.1.0, npm 11.13.0 and full history, 18 focused tests across four files passed after correcting the AWS secret key pattern. The first fixture run caught a missed long-form key name. Changed-file ESLint passed. Checks covered 156 links, 36 npm script references and 50 file references across the guides, skills, hook, workflows, conventions and this section. The root pointer, historical manifests, frozen hashes, change accounting and protected extension were unchanged from `c5b29142`.

- The scanner self-test and both staged safeguards passed on the Step 13C index. Architecture checks covered the working tree and index against HEAD and `c5b29142`. A separate temporary Git index compared the cumulative Step 13 destinations and additions with that same base.
- Both type projects and source lint passed. `npm.cmd test` passed 5,095 unit tests in 545 files and 34 serial tests in 13 files. The subsequent standalone architecture run passed 197 tests in 34 files. Strict test lint passed. The ratchet reported 1,346 removed diagnostics, zero new or replaced fingerprints and zero errors or warnings.
- A fresh export of the staged tree kept the checkout's ignored outputs and private inputs separate. Source and bundled workers validated all 15 registrations. The server and worker built. The dashboard guard rejected the first desktop build with dependencies linked outside the export. Copying dependencies inside the export and keeping all 14 workspace links local resolved it. The focused `npm.cmd run build:desktop` retry built the dashboard, server, worker and Windows host with the original guards. The rebuilt worker and `node --import tsx windows/check-dashboard.mjs --integrated` passed with isolated storage and 250 synthetic rows for the browser check.

All checkpoint checks passed after the focused retry. The full suites ran once. Verification excluded live HR systems, operator data, credentials, installation, signing and distribution.

### Step 14 handoff

Continue from [Step 14B](#step-14b-dashboard-fixes) with [14C verification](frontend-map.md#step-14c-verification). Preserve the protected extension and [release follow-ups](workspaces.md#task-10j-verification), including dependency review, clean-machine verification, signing and distribution. Prebuilt distribution stays deferred to Step 18.

## 4. Make the frontend map authoritative

- [x] Inventory the dashboard TSX files and design owners in the [frontend map](frontend-map.md). Separate production surfaces from demo and editor code.
- [x] Link the map from the dashboard instructions and documentation index.
- [x] Move the remaining visual checks into the map and retire competing design instructions.
- [x] Check the map against tracked and visible untracked TSX files in the architecture suite.
- [x] Recheck imports, shared controls, state owners and design references after the workspace and effect migrations.
- [x] 14B. Reproduce and address the [visual gaps](frontend-map.md#step-14b-visual-fixes) with targeted fixtures. Preserve the existing surfaces and authorization boundaries.
- [x] 14C. Complete the [synthetic review](frontend-map.md#step-14c-verification) and run the [full checkpoint](../../AGENTS.md#verification) once at the end.

### Step 14A component and design review

At `9312dd99`, the dashboard had 158 Git-visible TSX files. Following local runtime imports from `main.tsx` after stripping types reached 102. The remaining 56 comprise 19 workflow editor files, 34 development files and three components outside the production import graph (`AiAssistSection`, `ReferencePanels` and `BrowserChip`). The import trace identifies source owners. Runtime coverage still requires synthetic fixtures.

The [frontend map](frontend-map.md) now records the local CSS and React evidence, a read-only comparison with HR Relay `f543db9` and the proposed review targets. The [API reference](dashboard-api-reference.md) and [historical demo brief](../../apps/dashboard/src/components/dev/rebuild-demo/DESIGN.md) point there. Keep the [inventory guard](../../tests/unit/architecture/source-policy.test.ts) and the frozen rebuild records intact. Step 14A changes documentation only. Browser measurements, focus behavior and visual outcomes remain open.

**Focused verification.** On Windows with Node 26.1.0, 12 selected architecture cases passed across seven files. The map matched all 158 TSX paths exactly once. An isolated Git fixture confirmed the existing helper includes tracked and visible untracked components and excludes ignored files. Local link and anchor checks covered the map, incoming references, plan, API reference, documentation index and demo brief.

### Step 14B dashboard fixes

The [seven findings and fixture results](frontend-map.md#step-14b-visual-fixes) cover queue and history disconnects, overview counts, OCR panel width, Settings, search and stage cards, keyboard navigation, notifications and launch feedback. The production tab list now lives in `SurfaceTabs`, bringing the TSX inventory to 159. The overview measure counts non-failed work, which can include active runs. Stacked OCR panels scroll together. Wide layouts retain the sticky column. Reupload keeps its larger controls and separate flow. Account reads and automation use the existing backend contracts.

**Focused verification.** On Windows with Node 26.1.0, 94 tests passed in 11 selected files. Dashboard type checking, changed-file ESLint and staged safeguards passed. Run `node windows/check-dashboard-surfaces.mjs` for the [isolated Chromium scenarios](../../windows/check-dashboard-surfaces.mjs). Four runs covered light and dark themes at 1366 × 768 and 1024 × 720, including reduced motion, compact dialogs and 376 px and 920 px review panels. The fixture wrote 124 screenshots to a fresh temporary directory. It uses synthetic streams, isolated browser storage and stubbed reads with writes blocked.

### Step 14C checkpoint

The Step 14 checkpoint passed with focused retries for architecture and gallery fixes. The run covered both type projects, source and strict test lint, the frozen lint ratchet, 5,100 unit tests, 34 serial tests and 197 standalone architecture tests. All 15 workflows passed source and bundled validation. The dashboard, server, worker and desktop builds passed.

The [synthetic review](frontend-map.md#step-14c-findings-and-repeat-checks) covered 250-row loopback integration, light and dark surfaces and lifecycle checks including the editor and demo. After the last gallery changes, only the affected type, lint, build, lifecycle and integration checks ran again. Contrast and keyboard coverage was sampled and zoom was emulated. Spoken screen reader output, the native picker, installed WebView2 and live operator workflows remain unverified.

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
- [`docs/showcase/`](../showcase/) contains only synthetic examples allowed by the [staged safeguards](codebase-conventions.md#staged-safeguards). Preserve required rebuild manifests and historical design records at their existing paths until callers are updated.

**Done when** a new contributor can run the documented setup and offline checks, the local links resolve and the README contains no private configuration, real screenshots or unsupported feature claims.

## 7. Benchmark the dashboard

Use the same laptop, browser, power mode and synthetic dataset for each run. Measure cold and warm launch, idle CPU, memory after repeated navigation, search response, queue scrolling, log updates and notification latency. Include the existing 250-row fixture. Track typical and slow interactions separately. Use the measurements to choose the next change and repeat the same scenario after each improvement.

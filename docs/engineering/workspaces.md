# Application and package boundaries

Run `npm ci` at the repository root. Use one lockfile and the Node version in `.nvmrc`. npm links private workspaces by name. The package exports refer to TypeScript source. Development uses tsx and Vite. Both desktop builds resolve internal exports before bundling.

| Location | Responsibility |
| --- | --- |
| `apps/dashboard` | React interface, operator authentication, editor, synthetic demo, HTML, assets, styles and Vite configuration |
| `apps/desktop` | Windows host, loading screen, tray, WebView2 lifecycle and offline migration |
| `apps/server` | CLI, dashboard service composition, HTTP listener, Hono routes, operator authentication, SSE streams, development proxy and desktop server bundle |
| `apps/worker` | Source daemon, profile-first desktop entry and worker build. |
| `packages/contracts` | Run launch, OCR form types and review schemas, typed workflow schemas and parsers, daemon, task and session types, file IDs and worker count validation |
| `packages/domain` | Browser health, address normalization, OCR verification, timecard rules, name and ID rules, person matching, tracker entries, row classification, queue counts, presentation, status, runtime policy, teardown decisions, task controls and settings defaults |
| `packages/platform` | Operator, tracker and project paths, profile initialization and validation, source-only private lookup, safe output publication, URL validation, account and credential access, timeout helpers, process inspection, numeric environment options and the Node SQLite adapter |
| `packages/tracker` | Node persistence, tracker paths, logging, projection and history queries, files, preferences and maintenance |
| `packages/runtime` | Node workflow kernel, queues and claims, delegation, task control, worker lifecycle, recovery, dependency scheduling and execution observers |
| `packages/browser` | Node Playwright launches, sessions, SSO and Duo helpers, screenshots and page capture |
| `packages/services` | Node configuration, CLI parsing, OCR, AI, address lookup, roster matching, timecards, archives and workbooks |
| `packages/systems` | Node drivers, selector registries, shared page operations and system-specific login flows |
| `packages/workflows` | Workflow definitions, lazy catalog, setup and session binding, OCR forms, scheduler callbacks and source-only synthetic bindings |
| `packages/operations` | Dispatch, planning, approval, retry, recovery, uploads and editor bindings |
| `tooling` | Operational commands, diagnostics, selectors, schema and Data Bank generation, desktop bundling and inventory |
| `tooling/benchmarks` | Optional synthetic browser measurements |

Keep application entry points separate. Within workspaces, import shared code through named package exports, declare runtime dependencies in the consuming manifest and keep the dependency graph acyclic. Keep Node APIs out of portable packages. Domain code must remain independent of other packages. The worker imports the daemon through its public package entry. It resolves the [lazy workflow catalog](../../packages/workflows/src/catalog.ts) by package name.

The [workspace tests](../../tests/unit/architecture/workspaces.test.ts) check JavaScript and TypeScript under `apps` and `packages`, including type references and the dashboard alias. The root `src` guard rejects all Git-visible files. Backend command tools also use public package exports. Run `npm run test:architecture` after moving a boundary. Include a focused test for the behavior being moved.

## Task 10 today and at exit

**Today** the four apps and ten packages above exist. The Windows host lives in its app. The dashboard and server have no root import exceptions. Contracts use domain and Zod. Domain has no package dependencies. The Node runtime depends on contracts, domain, platform and tracker. Its Playwright and Zod imports are type-only. Workflow definitions and system drivers remain outside it.

**Task 10 exit checks**

- Each app owns its implementation and bootstraps. The dashboard owns React, HTML, styles and assets. The server owns HTTP and service composition. The worker owns daemon startup and execution. The desktop owns Windows startup and staging entry points.
- Browser and backend share portable types, validation and domain rules through named exports. Platform owns Node and OS access. Tracker owns persistence. Runtime, workflow and system adapters communicate through declared, acyclic interfaces. No app imports another app.
- Root `src` contains no application logic or forwarding shortcuts. Remove the legacy import list, root aliases across owners and build paths that bypass package exports. Place CLI commands with their app and operational, diagnostic and code generation tools under deliberate tooling entry points.
- From a clean checkout, run `npm ci`, unit and serial tests, architecture and staged checks, both type projects, lint and the test ratchet. Build the dashboard, server, worker and desktop, run isolated browser integration and verify a freshly relocated stage with synthetic storage.

Later work from Step 11 onward is separate. Prebuilt distribution remains deferred to Step 18.

### Task 10H handoff

The dashboard and server use declared workspace imports. The [source checker](../../scripts/architecture/changes.ts) carries budgets from removed originals and the [preservation guard](../../tests/unit/architecture/legacy-preservation.test.ts) resolves reviewed moves against the original paths and hashes. The [capability inventory](../../config/rebuild/legacy-capabilities.json) follows current UI owners. Leave general effect cleanup to Step 11.

Both original dashboard type projects passed with TypeScript 5.9.3. The consolidated project includes every browser TS and TSX file and the Vite configuration. An extra run with `--noUncheckedIndexedAccess` found five diagnostics in RunModal and two in StepPipeline. All seven are resolved. At Task 10H, the optional check reported 399 other diagnostics. [Step 11F](repository-plan.md#step-11f-dashboard-indexed-access) records the new baseline and resolution.

Task 10H verification on Windows with Node 26.1.0 passed 5,015 unit tests, 34 serial tests and 188 standalone architecture tests. A concurrent run hit the 60-second source-policy timeout. The standalone suite and full rerun passed in sequence with the original limits. The Vite proxy and demo loaded, and the production integration exercised the queue, logs, keyboard, search, settings, setup, synthetic Account, notifications and an authenticated multipart upload intercepted before OCR. Screenshots covered 1024 × 720 light and 1366 × 768 dark layouts. The relocated desktop passed the offline profile, browser and restore checks with 254 app files and 308 browser files unchanged.

### Task 10I handoff

The [server CLI](../../apps/server/src/cli.ts) owns dashboard, export, test-login and daemon-stop. The source launcher now invokes [worker main](../../apps/worker/src/main.ts) directly. The [multipart buffer parser](../../apps/server/src/http/multipart-buffer.ts) remains separate from the Hono request parser. Use `@hr-automation/services/workbooks/spreadsheet` directly. All former root `src` owners now live in workspaces or tooling.

The [server](../../apps/server/src/desktop.ts) and [worker](../../apps/worker/src/desktop.ts) import [profile initialization](../../packages/platform/src/desktop-profile.ts) first. The separate [migration command](../../apps/desktop/src/migrate.ts) owns preview, apply and rollback. The [source resolver](../../packages/platform/src/private-data.ts) normalizes Windows path separators for listed Data Bank files. The staged bundles exclude that resolver and fixture handlers.

The 20 supplemental errors from 10H are resolved. `npm run lint` now includes `scripts/architecture` and `tooling`. The queue benchmark reads browser globals inside the Playwright callback. Node globals are scoped to Node tooling. The 399 dashboard diagnostics were still outside the configured checks at Task 10I.

On Windows with Node 26.1.0, `npm test` passed 5,018 unit and 34 serial tests. The standalone architecture run passed 188 tests. Earlier runs hit the 60-second source-policy limit. The checker now gets comments and the TypeScript tree directly from the TypeScript ESLint parser without computing scopes or token lists. It compares against the old file only when the new one has findings. Both suites passed with the original limit. Run them in sequence.

Selector search and generation covered nine catalogs without drift. The isolated CLI checks exercised help, local record validation, a synthetic Data Bank and 12 schema exports. Dashboard integration and both benchmarks passed. The source, development bundle and relocated worker each validated all 15 registrations. Fresh relocation verified browser isolation, profile setup, migration, rollback and restore with 254 app files and 308 browser files unchanged. The redirected installer fixture passed interrupted upgrade, repair, rollback, uninstall and reinstall.

### Task 10J verification

Task 10 passed the exit checks on Windows x64 at `481257187522b20ec7a9e51ca7ff6d071b572e3b` with Node 26.1.0 and npm 11.13.0. The first clean clone at `e4cfa1de` exposed drift in all nine generated selector catalogs when Git converted LF to CRLF. [Git attributes](../../.gitattributes) now preserve LF for those catalogs. The [regression test](../../tests/unit/scripts/selectors/catalog.test.ts) exercises Git checkout filters with `core.autocrlf=true`. The existing content comparison remains exact apart from the generation date.

A second local clone started clean with 2,604 commits, no private inputs and no inherited dependencies. All 14 workspace links resolved into that clone. All 447 exported entries resolved. The workspace checks found no cycles, app imports across workspaces or legacy source bridges. Only the 13 deferred guides remain in root `src`.

To repeat the checks, start in the branch checkout with a clean process environment and the [Windows prerequisites](../../windows/README.md#local-staging). Keep the default Windows temporary path short for the installer fixture. Run the suites in sequence.

```powershell
$root = Join-Path $env:TEMP ([guid]::NewGuid().ToString('N').Substring(0, 12))
git clone --no-hardlinks --branch refactor/monorepo . "$root\repo"
if ($LASTEXITCODE) { throw "Clone failed" }
Set-Location -LiteralPath "$root\repo" -ErrorAction Stop
git switch --detach 481257187522b20ec7a9e51ca7ff6d071b572e3b
if ($LASTEXITCODE -or (git status --porcelain --ignored)) { throw "Expected a clean checkout" }
git status --short --branch
git rev-parse HEAD --is-shallow-repository
git merge-base --is-ancestor 263fcbcd HEAD
if ($LASTEXITCODE) { throw "Missing source policy history" }
$env:HRAUTO_TRACKER_DIR = (New-Item -ItemType Directory "$root\tracker").FullName
npm.cmd ci
if ($LASTEXITCODE) { throw "Dependency installation failed" }
npm.cmd test
npm.cmd run test:architecture
npm.cmd run typecheck:all
npm.cmd run lint
.\node_modules\.bin\eslint.cmd scripts/architecture tooling --max-warnings 0
npm.cmd run lint:legacy-tests-ratchet
npm.cmd run check:architecture
npm.cmd run check:architecture -- --staged
npm.cmd run check:architecture -- 85be8ef3
npm.cmd run check:architecture -- --staged 85be8ef3
node scripts/check-staged-private-data.mjs --self-test
node scripts/check-staged-private-data.mjs
npm.cmd run cli -- --help
npm.cmd run selector:search -- "comp rate"
npm.cmd run selectors:catalog
npm.cmd run worker:validate
npm.cmd run build:dashboard
npm.cmd run build:desktop-server
npm.cmd run build:desktop-worker
node dist/desktop/worker.mjs --validate
npm.cmd run build:desktop
node --import tsx windows/check-dashboard.mjs --integrated
npm.cmd run bench:queue
npm.cmd run bench:updates
npm.cmd run stage:browser
npm.cmd run stage:desktop
npm.cmd run verify:desktop
npm.cmd run build:installer
npm.cmd run verify:installer
```

- **Tests and guards** passed with 5,019 unit, 34 serial and 188 standalone architecture tests. Both type projects and lint runs passed. The source guards checked the migration from `85be8ef3` in both modes. The staged guards also checked the actual fix. The ratchet reported 1,256 existing errors and two warnings, 88 diagnostics removed and zero new or replaced diagnostics.
- **Developer commands** regenerated 489 selectors with only date changes. Setup with empty credential fields, local record validation with `--no-llm`, 12 schema exports and a synthetic Data Bank build passed. Vite served the dashboard and design kit with the API proxy and Live indicator working. Use `localhost:5173` and backend port 3838 together. The development event stream targets 3838 directly. Both 2,500-row benchmarks and the source and bundled desktop probes passed.
- **Builds and isolation** passed for the dashboard, server, worker and Windows host. The isolated browser integration used 250 synthetic rows. Source, development and relocated workers loaded all 15 registrations. Dashboard and release checks found no private markers or fixture leakage. Relocation exercised profile initialization, migration, rollback, tray restore and offline Chromium in ephemeral and persistent contexts. All 254 application and 308 browser files remained unchanged.
- **Installer** verification passed with redirected known folders and file-backed registration, including interrupted activation, upgrade, browser reuse, repair, rollback, uninstall, reinstall and preservation of user files. A nested temporary path exceeded the installer’s path limit during first-install staging. The same check passed with a fresh fixture directly under the standard temporary root.

npm reported 36 dependency vulnerabilities at install time (23 moderate, 11 high and two critical). Dependency review remains open. Step 11F resolved the dashboard diagnostics. See [Step 11G](repository-plan.md#step-11g-test-lint) for the subsequent test lint cleanup and combined checkpoint. Verification excluded live systems, credentials, real migration, actual installation, signing and distribution. Prebuilt distribution stays deferred to Step 18.

## Typed workflow inputs

[Contracts](../../packages/contracts/package.json) exports `@hr-automation/contracts/input-run-registry` for preview, normalization, duplicate handling, modes and option checks. Each `@hr-automation/contracts/inputs/<workflow>` entry owns the corresponding typed schema. Use [domain](../../packages/domain/package.json) for the workflow ID list and pure name and EID rules. The [dashboard](../../apps/dashboard/src/lib/input-run-presentation.ts) supplies labels, hints and mode switching behavior.

The [planner](../../packages/operations/src/run-launch.ts) parses the draft again, expands roster inputs and validates against the loaded workflow before checking item IDs and queue availability. Keep upload, setup, dispatch and rerun authorization on the server. A Match preview masks identifiers and replaces invalid input with a numbered error. A dry run must retain its flag through schema validation.

## Entry points

Run `npm run dev:dashboard` or `npm run build:dashboard` at the root. The [Vite configuration](../../apps/dashboard/vite.config.ts) uses `apps/dashboard/src` as its root for [HTML](../../apps/dashboard/src/index.html), public assets, the `@/` alias and Tailwind scanning. The HTML loads [main.tsx](../../apps/dashboard/src/main.tsx) directly. It installs operator authentication before mounting React. The CLI, Windows fallback build and staging use the same configuration. The development design system stays at `/components/dev/rebuild-demo/kit.html`.

Keep browser examples synthetic. Vite disables environment-file loading and client environment prefixes and rejects imports of the private helper, private files and operator settings. The dashboard build needs no `private/values.json`. The backend still uses local configuration. Never copy that configuration into the bundle.

The existing `npm run dashboard`, `dashboard:prod` and `dashboard:watch` commands run the server CLI, which registers the [server command](../../apps/server/src/dashboard.ts) with the [workspace listener](../../apps/server/src/server.ts). The command uses the existing argument parser and logger. These source launches continue to use tsx for workers even when a desktop build exists. The `--prod` flag selects static dashboard files.

Use `npm run cli -- --help` to inspect commands and `npm run worker:validate` to load the registrations offline. The [operational tools](../../tooling/ops/) back setup, Duo enrollment and tracker maintenance. The [diagnostics](../../tooling/diagnostics/) expose `diagnose:record`, `diagnose:run`, `diagnose:failure` and `diagnose:kronos`. Use `--no-llm` on the record check for local rules only. Kronos uses live authentication. Selector suggestions and text diagnostics can contact external providers. Use `schemas:export` and `data-bank:build` only in the intended project directory because both write generated output.

## Dashboard HTTP boundary

Both the source CLI and the [staged bootstrap](../../apps/server/src/desktop.ts) use the local [listener](../../apps/server/src/server.ts). The CLI supplies the tracker override. The staged entry initializes the profile first, validates the sibling worker and passes a loopback host and module-relative asset directory. It starts only the operator listener.

The listener replaces the remote-address header with the socket address before Hono sees a request. The [app](../../apps/server/src/http/app.ts) registers access and configuration checks before route families. The [hub](../../apps/server/src/http/routes/hub.ts) multiplexes subscriptions, with framing, backpressure and cleanup in [sse.ts](../../apps/server/src/http/sse.ts).

The listener's single runtime import is [dashboard-runtime.ts](../../apps/server/src/dashboard-runtime.ts). It builds services for the selected tracker and profile. The HTTP context exposes commands and queries without a database handle. [Tracker maintenance](../../packages/tracker/src/dashboard/maintenance.ts) rebuilds retained dates, checks configuration before recovery and returns a stop function for timers and the scheduler. [Live queries](../../packages/tracker/src/dashboard/live-queries.ts) handle projection revisions, JSONL fallback and coordinator attribution. [Queue composition](../../packages/operations/src/control/dashboard.ts) binds runtime cancellation and daemon shutdown to the application retry and approval handlers. Plans keep their tokens per app. The server passes request values to these services and translates results to the existing wire format.

### Tracker storage

Use named entries from [@hr-automation/tracker](../../packages/tracker/package.json). Its internal dependencies are contracts, domain and platform. The source CLI, worker, migration command, dashboard composition and offline tools share the same path and storage implementations. React imports queue rules and row types from domain. The server command and worker entry use the tracker logger. HTTP routes receive services and never open SQLite.

- `/jsonl`, `/session-events` and `/log` append audit records. Logging context uses one async store. Persistence failures use a separate diagnostic sink so they cannot re-enter the failing writer.
- `/state/db`, `/state/rebuild` and `/state/queries` share the existing versioned database. Rebuilds replay canonical JSONL paths, generations, offsets and deletion manifests. Task and attempt writes and OCR approval leases remain durable. The [dependency store](../../packages/tracker/src/tasks/store.ts) owns dependency records. The runtime owns claims and cancellation decisions.
- `/dashboard/scope`, `/dashboard/history` and `/dashboard/live-queries` use the selected root. Projection reads resolve the current file identity. Prepared statements and cached entry payloads distinguish replacement connections. The [inbox](../../packages/tracker/src/dashboard/inbox.ts) opens its own notification database and closes it on each operation.
- `/dashboard/documents` owns uploads and previews. Attachments have separate owner IDs and immutable content hashes. `/dashboard/preferences` validates profile updates, checks queue activity and accepts a download activity probe. Profile initialization stays in the staged bootstrap before settings load.
- `/dashboard/maintenance` prunes, rebuilds and starts the existing timers. [Runtime composition](../../apps/server/src/dashboard-runtime.ts) supplies the scheduler, failure and orphan scans, and OCR and oath recovery. A settings fault pauses workflow mutations. The listener stops maintenance on shutdown and port conflicts.

[Boundary tests](../../tests/unit/tracker/workspace.test.ts) exercise database replacement with a warm cache, notification persistence through replay and maintenance shutdown.

### Workflow runtime

Use the named entries in [@hr-automation/runtime](../../packages/runtime/package.json). The [worker entry](../../apps/worker/src/main.ts) selects a workflow and runs its daemon. The [application binding](../../packages/workflows/src/registration.ts) gives registered workflows a session launcher, setup checks, daemon capability lookup and an in-process runner. Delegation uses this runner without importing the catalog or forming a cycle with the kernel. The [session interface](../../packages/runtime/src/kernel/session.ts) keeps browser launch, authentication and capture in the adapter.

- The [queue](../../packages/runtime/src/daemon/queue.ts) claims work through the runtime task store on the tracker database. Worker ID, attempt and claim generation protect terminal writes. The daemon keeps the run registered until it can confirm the transition. Release parents only after child settlement, then wake their workers.
- [Worker shutdown](../../packages/runtime/src/daemon/shutdown.ts) owns process signals during daemon attempts. Stopping wakes parked work. Draining, forced shutdown, reassignment and user cancellation keep separate outcomes. In-process Windows exit cleanup targets sessions registered by this process.
- [Scheduling](../../packages/runtime/src/scheduler.ts) consumes the [tracker projection](../../packages/tracker/src/tasks/projection.ts) and application-supplied continuations. An unsuccessful continuation leaves the dependency pending. The existing maintenance gate and stop handle control the timer.
- [Orphan recovery](../../packages/runtime/src/orphan-recovery.ts) scans only after the grace period and a daemon liveness check. It verifies the queued task, run and attempt again inside the transaction. A concurrent claim or retry prevents both the terminal write and the failed tracker row.

Exercise these paths with [worker shutdown](../../tests/integration/worker-signals.test.ts), [continuations](../../tests/unit/core/runtime-scheduler.test.ts), [recovery](../../tests/unit/tracker/dashboard/sweeps.test.ts) and the existing queue, daemon and task suites.

### Browser dependencies

The dashboard imports shared code through named [domain](../../packages/domain/package.json) and [contracts](../../packages/contracts/package.json) exports. Domain owns OCR steps, operation status, queue status registration, settings reference, workflow design types, Data Bank and dry-run differences, step display and [runtime projection](../../packages/domain/src/workflow-runtime/projection.ts). The [dashboard type project](../../apps/dashboard/tsconfig.json) checks indexed access throughout its import graph, including shared TypeScript sources in contracts and domain. Run `npm run typecheck:dashboard` to verify it. Keep the editor and demo in the [frontend map](frontend-map.md). Browser modules cannot import workflow implementations, the planner or Node services.

### Browser sessions and operational services

Use [browser](../../packages/browser/package.json) from Node. [Session](../../packages/browser/src/session.ts) implements the runtime session interface. The application binds it in [core](../../packages/workflows/src/registration.ts). Keep browser profiles separate, respect cancellation during login and idle waits and release owned pages and processes on teardown. The staged Chromium resolver runs on demand. Login targets and their success conditions belong to system adapters.

[Services](../../packages/services/package.json) depends on contracts, domain, platform, runtime and tracker. The browser package uses services for configuration. Callers supply form specifications and callbacks, keeping browser sessions, the workflow catalog and application control out of services. Use narrow entries such as `@hr-automation/services/ocr/per-page` and `@hr-automation/services/workbooks/spreadsheet`. Load settings only after selecting the desktop profile. Keep provider keys, account access, browser state and service imports out of the dashboard.

The server command uses the CLI parser through a named export. The desktop bundler resolves package names through the manifests and rejects relative imports into another package.

### System adapters

Import drivers through the named entries of [systems](../../packages/systems/package.json), for example `@hr-automation/systems/ucpath/navigate`. Shared page actions and identity checks live in `@hr-automation/systems/common`. The [separation rules](../../packages/domain/src/separation-job.ts) compare job identities for Kuali and UCPath. Keep workflow planning, write authorization, cancellation and dry-run decisions in the callers.

[Login](../../packages/systems/src/auth/login.ts) uses ServiceNow navigation and the OnBase selectors and page state. The [Duo flow list](../../packages/systems/src/auth/duo-login-flows.ts) binds eight independent logins, including the I-9 portal. SharePoint keeps its ADFS download sequence in the workflow. Browser owns session isolation, SSO fields, Duo polling and the shared queue. Browser and services must never import drivers.

The [selector tools](../../tooling/selectors/) read the nine registries in [the workspace](../../packages/systems/src/). Run `npm run selector:search "comp rate"` to look up a selector and `npm run selectors:catalog` to regenerate the catalogs. The [drift gate](../../tests/unit/scripts/selectors/catalog.test.ts) checks all nine systems. Regeneration does not verify a selector against a site.

#### Page state and confirmation

| Adapter | What to check |
| --- | --- |
| [UCPath Classic](../../packages/systems/src/ucpath/transaction.ts) | Resolve the content frame and clear the modal mask between tabs. Arm the hide/detach wait on the original control **before** triggering a fragment refresh. Resolve the replacement again, including grid indices that reset after position entry. Verify values after leaving the field. Last Date Worked needs the checked override and a matching date in the actual field, even when comments mention it. |
| [Workforce Job Summary](../../packages/systems/src/ucpath/job-summary.ts) | Handle a direct detail redirect or open the matching Fluid result row. Pair frozen dates with scrolling cells by row and reject inconsistent tables. For separations use the latest row on or before the date on each tab. The picker uses the earliest row if all dates are later, and the latest if no usable cutoff was supplied. For pay changes require complete history and agreement across tabs by record, date and sequence. |
| [Kuali](../../packages/systems/src/kuali/navigate.ts) | Locate the requested document across Action List pages. Trim padded inputs and verify edits. Match department code first, then normalized names, and select by index. For Task 1 verify the transaction field, blur edited fields and use the navigation Save. Reopen the original URL and compare transaction number, termination effective date and timekeeper comments. A screenshot taken before Save documents intent only. |
| [I-9](../../packages/systems/src/i9/create.ts) | Keep [search](../../packages/systems/src/i9/search.ts) separate from creation. Verify one worksite for the six-digit department and check the selected text. After Save & Continue allow for late confirmation, duplicate selection, validation errors or a saved profile route. Remote creation requires an exact success alert followed by the same profile's post-create route. Errors take precedence. Reconcile timeouts or a different route before any retry. |
| [New Kronos](../../packages/systems/src/new-kronos/navigate.ts) | Search the portal frame and page. A result wins over the empty placeholder, which must persist for two seconds to settle as absent. Require selection to enable Go To. Check the exact EID in the timecard header and verify rendered dates after switching periods. A complete scan needs aligned date and punch rows through the end of the requested range. Reset to Home between People edits and verify the People header separately. |
| [Old Kronos](../../packages/systems/src/old-kronos/reports.ts) | Reacquire frames after refresh. Verify period changes from the selector value and rendered dates. Snapshot status row IDs before Run Report, follow a new row to Complete and select that row before View Report. Capture downloads from the page or popup. The filesystem fallback must reject a new PDF with the wrong filename. |

For file transfers and form confirmation see [CRM](../workflow/crm-doc-download.md#document-selection), [SharePoint](../workflow/sharepoint-download.md#download-sequence), [OnBase](../workflow/onbase.md#import-checks) and [ServiceNow](../workflow/oath-upload.md#ticket-reconciliation). For pay changes see [payroll](../workflow/payroll.md).

#### Selector evidence

In each system, pair every exported selector function in `selectors.ts` with one record in `selectors.json`. Use the qualified name, a concise summary, search tags and a verified ISO date. Keep `verifiedDate` null when per-function evidence is absent. The [generator](../../tooling/selectors/catalog.ts) reads line links from TypeScript and rejects missing, duplicate, stale or malformed records. The [system](../../tests/unit/systems/inline-selectors.test.ts) and [workflow](../../tests/unit/architecture/inline-selectors-workflows.test.ts) guards match the exact reviewed locator calls, including chained and dynamic probes. New selectors belong in the registry.

The migration preserves the catalog evidence at `f0539d4f`. Several older stamps applied to groups, constants or adjacent lines outside the indexed descriptions. Keep these separate from the individual catalog dates.

- ServiceNow HR Inquiry recorded Subject, Description, file and Submit on 2026-05-01, the two Select2 fields and their visible anchors on 2026-06-02, search and result selection on 2026-06-04 and inherited attachment confirmation on 2026-07-08. Open the visible anchor before typing into the drop. The accessible focus input sits offscreen.
- Kuali recorded the Save fallback chain on 2026-04-10. Try the action bar, generic navigation and exact Save role in order.
- New Kronos recorded the first result slat on 2026-07-06. Old Kronos recorded the Run, View, Check Status and Refresh Status fallback lists on 2026-03-16.
- UCPath recorded the Classic frame and Smart HR tabs on 2026-03-16, PayPath edit controls on 2026-03-17, oath signature on 2026-04-22, Person Org Summary, PayPath and transaction status on 2026-04-24, and SS Smart HR search and emergency contact IDs on 2026-08-05. Resolve Classic content through `getContentFrame`. Grid IDs can change after refresh. Keep the accessible name first where reliable and retain the refreshed and original ID fallbacks.

### Workflow catalog and operations

[Workflows](../../packages/workflows/package.json) owns the 15 daemon imports in [the catalog](../../packages/workflows/src/catalog.ts). Listing names loads no implementations. The worker, dispatch, orphan recovery and run planner share the lazy lookup. [Registration](../../packages/workflows/src/registration.ts) supplies the browser session, desktop setup checks, daemon capability and in-process delegation to the kernel. The desktop entries initialize the selected profile first. [Dashboard metadata](../../packages/workflows/src/metadata.ts) registers the full dashboard set, including OCR and SharePoint. Old Kronos Reports remains source-only and retains its original workbook location.

[Form registration](../../packages/workflows/src/forms/registry.ts) combines emergency contact, oath, OnBase, Verify and I-9 with their schemas. Verify loads Person Lookup and I-9 Lookup sequentially through the catalog. I-9 Check and Person Lookup share [read-only search](../../packages/workflows/src/shared/person-lookup/lookup.ts). The [scheduler binding](../../packages/workflows/src/tasks/scheduler.ts) supplies both OCR continuations to the runtime for preparation and maintenance. Neither services nor runtime imports the catalog.

[Operations](../../packages/operations/package.json) depends on workflows. [Control](../../packages/operations/src/control/dashboard.ts) selects retries and approvals and preserves attempt ownership. [Uploads](../../packages/operations/src/uploads.ts) use the OCR preparation path. [HTTP routes](../../apps/server/src/http/routes/) parse requests and [map operation outcomes](../../apps/server/src/http/responses.ts) to response bodies and status codes. The planner keeps its own tickets and rechecks the source and queue at dispatch.

#### Write and retry boundaries

- Before leaving the selected CRM onboarding record, capture the department and recruitment numbers and the iDocs viewer reference. Logs may identify the fields being read. Keep their values out of diagnostics. After entering an employee ID in UCPath, compare the displayed name with the expected person before continuing. A syntactically valid ID can resolve to another person. Follow the [refresh checks](#page-state-and-confirmation). Use `effectiveDateKey` for new code and retain `workLocationDateKey` for compatibility.
- Keep I-9 searches read-only. [Retry](../../tests/unit/control/retry-i9-check-guard.test.ts) must refuse reconstruction from tracker strings. A legacy separations row could launch a termination and a current row lacks the nested search input. Use the original task input or repeat the upload. Historical previews may contain `ucpathFound`, `matchedEmplId`, `matchedName`, `personMatchStatus`, `personMatchTraceId`, `section2Name`, `section2DocNumber` and `section2HireDate`. Preserve those reads. Current checks own their verdicts on member rows and each sheet carries its own uniform identity and hire fields.
- Keep [OCR review and retry](../workflow/ocr.md#approval-and-retry-ownership) separate from [oath ticket reconciliation](../workflow/oath-upload.md#ticket-reconciliation). A failed lookup or uncertain submission must remain visible across attempts.
- Explicitly discarded errors in legacy catch blocks cover optional storage, probes, fallback navigation and cleanup. A missed probe must still reach the authoritative wait, timeout or readback. Never use an ignored error as proof that a lookup was empty or a write succeeded.

### Editor and Data Bank

[Server composition](../../apps/server/src/dashboard-runtime.ts) binds the selected tracker and profile to the [editor](../../packages/operations/src/editor.ts) and [effective presentation](../../packages/operations/src/workflow-presentation/effective.ts). Tracker stores [designs](../../packages/tracker/src/workflow-design/store.ts) and [overrides](../../packages/tracker/src/workflow-presentation/override-store.ts). The [Data Bank store](../../packages/tracker/src/workflow-design/data-bank-store.ts) returns null for a missing index before consulting any optional resolver. Only the source CLI supplies the development resolver. Desktop launches read the selected profile directly. Profile initialization still precedes imports of settings and workflows.

## Desktop worker

`npm run build:desktop-server` and the Windows build produce `dist/desktop/server.mjs` and `dist/desktop/worker.mjs`. Use `npm run build:desktop-worker` for the worker alone. The [shared esbuild configuration](../../tooling/desktop/build.mjs) includes local dynamic workflow imports and preserves module-relative paths for settings, private data and assets. Both bundles resolve the worker beside the running module, including when a worker delegates. A missing worker fails before opening a daemon log. The registry passes the workflow name directly to the current Node executable and preserves the browser mode, inherited configuration and tracker override.

The [launch test](../../tests/unit/core/daemon/worker-launch.test.ts) builds a launcher and worker in a temporary directory with only external npm dependencies linked. It runs `node dist/desktop/worker.mjs --validate` to load the workflow registrations without starting a daemon, opening a browser or requesting credentials.

The development host still sets the project working directory and uses system Node 26 with built-in SQLite. Development bundles resolve external npm packages from the checkout. Keep runtime settings, private values, credentials, browser profiles and work files outside the build.

## Staged Windows folder

Use `npm run stage:browser` to prepare or verify the shared Chromium revision, `npm run stage:desktop` to build a fresh x64 folder and `npm run verify:desktop` to exercise relocated copies. See the [Windows instructions](../../windows/README.md#local-staging) for prerequisites, paths and alternate destinations. The staged host is compiled separately with the same loading screen and tray. It resolves program files beside itself and passes a writable profile working directory, `HRAUTO_DESKTOP_DATA` and `HRAUTO_TRACKER_DIR` to local Node. The worker inherits these paths. Startup settings and API writes share the same profile. Verification uses a fresh temporary data root.

The [production entry](../../apps/server/src/desktop.ts) starts the workspace loopback listener with a module-relative static directory and no development proxy. The [desktop builder](../../tooling/desktop/build.mjs) bundles JavaScript including ExcelJS, Zod and Google GenAI. It rejects unaccounted external imports and excludes the offline fixture resolver, private loader and scripted workflow handlers. OCR examples use invented values. The [runtime file list](../../tooling/desktop/runtime.mjs) selects lockfile-matched Playwright, PDF, Canvas and keyring assets. Keep the dynamic keyring load and PDF.js worker, fonts, CMaps and nested Canvas version in view when changing dependencies. Recheck the manifest and relocation after lockfile changes.

The [runtime input inventory](desktop-inputs.md) lists deployment settings, per-feature requirements, development defaults and isolation checks. Both staged entry points validate the profile and tracker before importing application settings. The Windows-only `Migrate.exe` holds an exclusive read handle for a closed tracker and calls the bundled `dist/desktop/migrate.mjs` entry. [Migration and rollback](../../windows/migration.md) are separate from startup and have no HTTP route.

The local application measured 254 files totaling 162,511,855 bytes (155.0 MiB), including Node (94.2 MiB) and the Canvas binding and ICU data (36.0 MiB). The separate Chromium revision adds 308 files totaling 435,574,347 bytes (415.4 MiB) once per revision. Together they need 570.4 MiB excluding the shared WebView2 Runtime and writable state.

The [staged worker entry](../../apps/worker/src/desktop.ts) starts the workflow daemon CLI when executed. Importing its browser launcher lets the [relocation check](../../windows/verify-stage.mjs) exercise the same packaged code without queueing a workflow. The [browser resolver](../../packages/browser/src/chromium.ts) runs on demand in staged bundles only. Verify both paths after changing Playwright. The smoke check uses an offline file and disabled extension discovery. It does not establish document processing accuracy, authentication or readiness to run HR jobs.

On Windows the test runner uses up to four parallel workers. The recovery test starts four child processes to contend for one file lock. Run it with the serial project to isolate it from other test files while preserving the concurrent writes within that test.

## Offline test data

Run `npm test` without a `private` directory. The offline Vitest resolver and the Node preload inherited by test subprocesses route value lookups to [synthetic examples](../../tests/fixtures/offline-values.ts). Unknown labels throw. Use reserved email domains and invented identities for new examples. Keep related inputs and expected results independent, including the noisy and normalized forms of an ID.

Tests that need files should open a synthetic fixture or the tracked, sanitized input directly. The live configuration and application entry points use the production loader. Dashboard and desktop builds reject imports from `tests/fixtures`.

## Windows and responsiveness

Run `npm run build:desktop` from the root to compile the dashboard, local server, worker and Windows host without installing them. The host uses the shared WebView2 runtime. See the [delivery plan](repository-plan.md) for packaging and profile migration. The [packaged workspace](../../windows/README.md#first-launch-and-work-files) is independent of runtime state. Source defaults and explicit references remain unchanged.

Build with synthetic configuration for browser measurements. Run `npm run bench:queue` after a dashboard build. It serves an isolated 2,500-row queue, scrolls for 120 animation frames and samples idle renderer work. Compare repeated runs on the same machine, power mode and display settings with other tests stopped. Frame intervals reflect browser scheduling. Renderer task time excludes the host, backend and other browser processes. The check requires scrolling and a bounded set of mounted rows. Timing values are diagnostic.

## Live queue updates

Run `npm run bench:updates` from the root on an otherwise idle machine. It reports two independent processing times for 2,500 synthetic rows. Sidebar time includes grouping and counting. Update time includes reconciliation of a single status change in a previously loaded list, excluding transport and React rendering. Each sample series uses six warmups and 31 observations.

The slow reader test leaves the stream unread and counts accepted 256 KiB frames up to 128. A stream uses an 8 MiB high-water mark. Each frame costs at least 16 KiB of the budget to preserve the 512-message limit. During synchronous startup, a frame costs at most 1 MiB of the budget so a large queue can share the first delivery with other topics. The actual byte count can exceed the high-water mark by a frame or during startup. A disconnected client gets fresh snapshots when it reconnects.

The cache check fills 16 keys, waits for expiry and measures the JavaScript heap after forced collection. The numbers are relative to the starting heap and can dip below zero as unrelated objects are collected. They do not represent total process memory.

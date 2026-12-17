# Application and package boundaries

Run `npm ci` at the repository root. Use one lockfile and the Node version in `.nvmrc`. npm links private workspaces by name. The package exports refer to TypeScript source. Development uses tsx and Vite. Both desktop builds resolve internal exports before bundling.

| Location | Responsibility |
| --- | --- |
| `apps/dashboard` | Browser bootstrap, operator fetch authentication before mount and Vite development and production configuration |
| `apps/desktop` | Windows host, loading screen, tray and WebView2 lifecycle |
| `apps/server` | Dashboard CLI, HTTP and Capture listeners, Hono routes, operator authentication, SSE streams, development proxy and desktop server bundle |
| `apps/worker` | Workflow daemon entry point and desktop worker build. The original `src/cli-daemon.ts` forwards source launches here. |
| `packages/contracts` | Run launch, typed workflow schemas and parsers, task and session types, file IDs and worker count validation |
| `packages/domain` | Pure name and ID rules, person matching, tracker entries, row classification, queue counts, presentation, status, runtime policy and settings defaults |
| `packages/platform` | Operator, tracker and project paths, profile validation, safe output publication, URL validation and the Node SQLite adapter |
| `src/dashboard` | React features, HTML and assets |
| `packages/tracker` | Node persistence, tracker paths, logging, projection and history queries, files, preferences and maintenance |
| `src/tracker` | Tracked workflow execution, scheduling, recovery actions, editor, exports, authorization observers and upload services |
| `tooling/benchmarks` | Optional synthetic browser measurements |

Keep application entry points separate. Within workspaces, import shared code through named package exports, declare runtime dependencies in the consuming manifest and keep the dependency graph acyclic. Keep Node APIs out of portable packages. Domain code must remain independent of other packages. The worker still imports the daemon and workflow loader from the original runtime. Remove those exceptions when the runtime moves.

The [workspace tests](../../tests/unit/architecture/workspaces.test.ts) check JavaScript and TypeScript under `apps` and `packages`, plus backend and dashboard imports under `src`, including types and reachable domain modules. Run `npm run test:architecture` after moving a boundary. Include a focused test for the behavior being moved.

## Task 10 today and at exit

**Today** the four apps and four packages above exist. The Windows host lives in its app. The dashboard, server and worker still depend on root source. Contracts use domain and Zod. Domain has no package dependencies. The runtime, workflow and system boundaries below are proposed interfaces, with no commitment to one package per directory.

**Task 10 exit checks**

- Each app owns its implementation and bootstraps. The dashboard owns React, HTML, styles and assets. The server owns HTTP and service composition. The worker owns daemon startup and execution. The desktop owns Windows startup and staging entry points.
- Browser and backend share portable types, validation and domain rules through named exports. Platform owns Node and OS access. Tracker owns persistence. Runtime, workflow and system adapters communicate through declared, acyclic interfaces. No app imports another app.
- Root `src` contains no application logic or forwarding shortcuts. Remove the legacy import list, root aliases across owners and build paths that bypass package exports. Place CLI commands with their app and operational, diagnostic and code generation tools under deliberate tooling entry points.
- From a clean checkout, run `npm ci`, unit and serial tests, architecture and staged checks, both type projects, lint and the test ratchet. Build the dashboard, server, worker and desktop, run isolated browser integration and verify a freshly relocated stage with synthetic storage.

Later work from Step 11 onward is separate. Prebuilt distribution remains deferred to Step 18.

## Typed workflow inputs

[Contracts](../../packages/contracts/package.json) exports `@hr-automation/contracts/input-run-registry` for preview, normalization, duplicate handling, modes and option checks. Each `@hr-automation/contracts/inputs/<workflow>` entry owns the corresponding typed schema. Use [domain](../../packages/domain/package.json) for the workflow ID list and pure name and EID rules. The [dashboard](../../src/dashboard/lib/input-run-presentation.ts) supplies labels, hints and mode switching behavior.

The [planner](../../src/tracker/dashboard/run-launch.ts) parses the draft again, expands roster inputs and validates against the loaded workflow before checking item IDs and queue availability. Keep upload, setup, dispatch and rerun authorization on the server. A Match preview masks identifiers and replaces invalid input with a numbered error. A dry run must retain its flag through schema validation.

## Entry points during migration

Run `npm run dev:dashboard` or `npm run build:dashboard` at the root. The [dashboard workspace](../../apps/dashboard/) keeps the Vite root at `src/dashboard` for the existing HTML, public assets, Tailwind scanning and development demo URLs. The HTML entry forwards to the workspace, which imports the existing app, operator authentication and stylesheet. The root Vite config forwards desktop fallback builds and CLI development launches to the workspace.

Keep browser examples synthetic. Vite disables environment-file loading and client environment prefixes and rejects imports of the private helper, private files and operator settings. The dashboard build needs no `private/values.json`. The backend still uses local configuration. Never copy that configuration into the bundle.

The existing `npm run dashboard`, `dashboard:prod` and `dashboard:watch` commands run the root CLI, which registers the [server command](../../apps/server/src/dashboard.ts) with the [workspace listener](../../apps/server/src/server.ts). The command uses the existing argument parser, Capture service and logger. These source launches continue to use tsx for workers even when a desktop build exists. The `--prod` flag selects static dashboard files.

## Dashboard HTTP boundary

Both the source CLI and the [staged bootstrap](../../src/desktop-server.ts) import `@hr-automation/server/listener`. The CLI supplies the tracker override and starts a second, token-scoped phone listener. The staged entry initializes the profile first, validates the sibling worker and passes a loopback host and module-relative asset directory. It starts only the operator listener.

The listener replaces the remote-address header with the socket address before Hono sees a request. The [app](../../apps/server/src/http/app.ts) registers access and configuration checks before route families. The phone app has a separate route filter and CORS policy. The [hub](../../apps/server/src/http/routes/hub.ts) multiplexes subscriptions, with framing, backpressure and cleanup in [sse.ts](../../apps/server/src/http/sse.ts).

The listener's single runtime import is [dashboard-runtime.ts](../../src/dashboard-runtime.ts). It builds services for the selected tracker and profile. The HTTP context exposes commands and queries without a database handle. [Tracker maintenance](../../packages/tracker/src/dashboard/maintenance.ts) rebuilds retained dates, checks configuration before recovery and returns a stop function for timers and the scheduler. [Live queries](../../packages/tracker/src/dashboard/live-queries.ts) handle projection revisions, JSONL fallback and coordinator attribution. [Queue control](../../src/control/dashboard.ts) owns cancellation, retries and daemon shutdown. Plans keep their tokens per app. The server passes request values to these services and translates results to the existing wire format.

### Tracker storage

Use named entries from [@hr-automation/tracker](../../packages/tracker/package.json). Its internal dependencies are contracts, domain and platform. The source CLI, worker, migration command, dashboard composition and offline tools share the same path and storage implementations. React imports queue rules and row types from domain. The server command and worker entry use the tracker logger. HTTP routes receive services and never open SQLite.

- `/jsonl`, `/session-events` and `/log` append audit records. Logging context uses one async store. Persistence failures use a separate diagnostic sink so they cannot re-enter the failing writer.
- `/state/db`, `/state/rebuild` and `/state/queries` share the existing versioned database. Rebuilds replay canonical JSONL paths, generations, offsets and deletion manifests. Task and attempt writes and OCR approval leases remain durable. The [dependency store](../../packages/tracker/src/tasks/store.ts) owns dependency records. Daemon claims and cancellation decisions remain in core and control.
- `/dashboard/scope`, `/dashboard/history` and `/dashboard/live-queries` use the selected root. Projection reads resolve the current file identity. Prepared statements and cached entry payloads distinguish replacement connections. The [inbox](../../packages/tracker/src/dashboard/inbox.ts) opens its own notification database and closes it on each operation.
- `/dashboard/documents` owns uploads and previews. Attachments have separate owner IDs and immutable content hashes. `/dashboard/preferences` validates profile updates, checks queue activity and accepts a download activity probe. Profile initialization stays in the staged bootstrap before settings load.
- `/dashboard/maintenance` prunes, rebuilds and starts the existing timers. [Runtime composition](../../src/dashboard-runtime.ts) supplies the scheduler, failure and orphan scans, Capture expiry and OCR and oath recovery. A settings fault pauses workflow mutations. The listener stops maintenance on shutdown and port conflicts.

[Boundary tests](../../tests/unit/tracker/workspace.test.ts) exercise database replacement with a warm cache, notification persistence through replay and maintenance shutdown.

### Remaining browser dependencies

The workspace entry still imports `App`, operator authentication and CSS from `src/dashboard`. The HTML bridge, React features, editor, demo and assets remain there. Direct imports from `src/domain` include data points, OCR names, cancellation and steps, operation status, queue status registration, settings reference, SharePoint status, workflow design types, Data Bank and dry-run differences, step display and runtime projection. Registration and settings also reach workflow statuses, identity approval and browser health. No browser module imports a workflow implementation or planner.

### Remaining runtime dependencies

- `src/dashboard-runtime.ts` still composes roster lookup, workflow definitions and presentation overrides with kernel metadata. The editor owns design files and its optional Data Bank depends on the development private loader. Capture sessions, account access and AI helpers depend on runtime services.
- Dependency scheduling still calls OCR continuations. Orphan recovery loads workflows, reads daemon state, transitions queue tasks and wakes parents. Tracked workflow lifecycle and signal handling, browser observers and workbook exports remain with their callers.
- The planner still uses desktop setup, kernel input and item ID helpers, workflow loading, run source queries and daemon enqueue. Move dispatch, OCR and oath upload operations with their control and worker dependencies. Their legacy result objects still carry status and body fields. Translate typed service results in the server routes when removing that coupling.
- Replace the runtime import once those packages supply the services. Move the parser and Capture tunnel used by the CLI to named exports and remove the two server composition entries in [the workspace guard](../../scripts/architecture/workspaces.ts). Keep desktop profile initialization ahead of settings imports.

## Desktop worker

`npm run build:desktop-server` and the Windows build produce `dist/desktop/server.mjs` and `dist/desktop/worker.mjs`. Use `npm run build:desktop-worker` for the worker alone. The [shared esbuild configuration](../../tooling/desktop/build.mjs) includes local dynamic workflow imports and preserves module-relative paths for settings, private data and assets. Both bundles resolve the worker beside the running module, including when a worker delegates. A missing worker fails before opening a daemon log. The registry passes the workflow name directly to the current Node executable and preserves the browser mode, inherited configuration and tracker override.

The [launch test](../../tests/unit/core/daemon/worker-launch.test.ts) builds a launcher and worker in a temporary directory with only external npm dependencies linked. It runs `node dist/desktop/worker.mjs --validate` to load the workflow registrations without starting a daemon, opening a browser or requesting credentials.

The development host still sets the project working directory and uses system Node 26 with built-in SQLite. Development bundles resolve external npm packages from the checkout. Keep runtime settings, private values, credentials, browser profiles and work files outside the build.

## Staged Windows folder

Use `npm run stage:browser` to prepare or verify the shared Chromium revision, `npm run stage:desktop` to build a fresh x64 folder and `npm run verify:desktop` to exercise relocated copies. See the [Windows instructions](../../windows/README.md#local-staging) for prerequisites, paths and alternate destinations. The staged host is compiled separately with the same loading screen and tray. It resolves program files beside itself and passes a writable profile working directory, `HRAUTO_DESKTOP_DATA` and `HRAUTO_TRACKER_DIR` to local Node. The worker inherits these paths. Startup settings and API writes share the same profile. Verification uses a fresh temporary data root.

The [production entry](../../src/desktop-server.ts) starts the workspace loopback listener with a module-relative static directory and no development proxy or Capture sidecar. The [desktop builder](../../tooling/desktop/build.mjs) bundles JavaScript including ExcelJS, Zod and Google GenAI. It rejects unaccounted external imports and excludes the offline fixture resolver, private loader and scripted workflow handlers. OCR examples use invented values. The [runtime file list](../../tooling/desktop/runtime.mjs) selects lockfile-matched Playwright, PDF, Canvas, keyring and Capture assets. Keep the dynamic keyring load and PDF.js worker, fonts, CMaps and nested Canvas version in view when changing dependencies. Recheck the manifest and relocation after lockfile changes.

The [runtime input inventory](desktop-inputs.md) lists deployment settings, per-feature requirements, development defaults and isolation checks. Both staged entry points validate the profile and tracker before importing application settings. The Windows-only `Migrate.exe` holds an exclusive read handle for a closed tracker and calls the bundled `dist/desktop/migrate.mjs` entry. [Migration and rollback](../../windows/migration.md) are separate from startup and have no HTTP route.

The local application measured 258 files totaling 163,914,216 bytes (156.3 MiB), including Node (94.2 MiB) and the Canvas binding and ICU data (36.0 MiB). The separate Chromium revision adds 308 files totaling 435,574,347 bytes (415.4 MiB) once per revision. Together they need 571.7 MiB excluding the shared WebView2 Runtime and writable state.

The [staged worker entry](../../src/desktop-worker.ts) starts the workflow daemon CLI when executed. Importing its browser launcher lets the [relocation check](../../windows/verify-stage.mjs) exercise the same packaged code without queueing a workflow. The [browser resolver](../../src/infra/browser/chromium.ts) runs on demand in staged bundles only. Verify both paths after changing Playwright. The smoke check uses an offline file and disabled extension discovery. It does not establish document processing accuracy, authentication or readiness to run HR jobs.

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

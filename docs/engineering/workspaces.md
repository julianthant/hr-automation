# Application and package boundaries

Run `npm ci` at the repository root. Use one lockfile and the Node version in `.nvmrc`. npm links private workspaces by name. The package exports refer to TypeScript source. Development uses tsx and Vite. The desktop server build resolves internal exports before bundling.

| Location | Responsibility |
| --- | --- |
| `apps/dashboard` | Browser bootstrap, operator fetch authentication before mount and Vite development and production configuration |
| `apps/desktop` | Windows host, loading screen, tray and WebView2 lifecycle |
| `apps/server` | Dashboard CLI options, local startup, optional Capture tunnel, development proxy and desktop server bundle |
| `apps/worker` | Workflow daemon entry point. The original `src/cli-daemon.ts` forwards existing launches here. |
| `packages/contracts` | Shared run launch validation and types |
| `packages/domain` | Pure person matching rules |
| `packages/platform` | Resolution of the existing operator, tracker and project paths |
| `src/dashboard` and `src/tracker/dashboard` | React features, HTML, assets, HTTP listeners and API routes during migration |
| `tooling/benchmarks` | Optional synthetic browser measurements |

Keep application entry points separate. Within workspaces, import shared code through named package exports, declare runtime dependencies in the consuming manifest and keep the dependency graph acyclic. Keep Node APIs out of portable packages. Domain code must remain independent of other packages. The worker still imports the daemon, workflow loader and logger from the original runtime. Remove those exceptions when the runtime moves.

The [workspace tests](../../tests/unit/architecture/workspaces.test.ts) check these rules for JavaScript and TypeScript under `apps` and `packages`. Run `npm run test:architecture` after moving a boundary. Include a focused test for the behavior being moved.

## Entry points during migration

Run `npm run dev:dashboard` or `npm run build:dashboard` at the root. The [dashboard workspace](../../apps/dashboard/) keeps the Vite root at `src/dashboard` for the existing HTML, public assets, Tailwind scanning and development demo URLs. The HTML entry forwards to the workspace, which imports the existing app, operator authentication and stylesheet. The root Vite config forwards desktop fallback builds and CLI development launches to the workspace.

Keep browser examples synthetic. Vite disables environment-file loading and client environment prefixes and rejects imports of the private helper, private files and operator settings. The dashboard build needs no `private/values.json`. The backend still uses local configuration. Never copy that configuration into the bundle.

The existing `npm run dashboard`, `dashboard:prod` and `dashboard:watch` commands run the root CLI, which registers the [server command](../../apps/server/src/dashboard.ts) with the tracker listener. The command uses the existing argument parser, Capture service and logger. `npm run build:desktop-server` and the Windows build use [one esbuild entry](../../apps/server/build.mjs). Bundling the CLI preserves the desktop arguments and module-relative paths. The outputs remain `dist/dashboard/index.html` and `dist/desktop/server.mjs`.

On Windows the test runner uses up to four parallel workers. The recovery test starts four child processes to contend for one file lock. Run it with the serial project to isolate it from other test files while preserving the concurrent writes within that test.

## Windows and responsiveness

Run `npm run build:desktop` from the root to compile the dashboard, local server and Windows host without installing them. The host uses the shared WebView2 runtime. The development build still references a local checkout and Node. See the [delivery plan](repository-plan.md) for packaging and profile migration. Moving the path resolver preserves existing data locations.

Build with synthetic configuration for browser measurements. Run `npm run bench:queue` after a dashboard build. It serves an isolated 2,500-row queue, scrolls for 120 animation frames and samples idle renderer work. Compare repeated runs on the same machine, power mode and display settings with other tests stopped. Frame intervals reflect browser scheduling. Renderer task time excludes the host, backend and other browser processes. The check requires scrolling and a bounded set of mounted rows. Timing values are diagnostic.

## Live queue updates

Run `npm run bench:updates` from the root on an otherwise idle machine. It reports two independent processing times for 2,500 synthetic rows. Sidebar time includes grouping and counting. Update time includes reconciliation of a single status change in a previously loaded list, excluding transport and React rendering. Each sample series uses six warmups and 31 observations.

The slow reader test leaves the stream unread and counts accepted 256 KiB frames up to 128. A stream uses an 8 MiB high-water mark. Each frame costs at least 16 KiB of the budget to preserve the 512-message limit. During synchronous startup, a frame costs at most 1 MiB of the budget so a large queue can share the first delivery with other topics. The actual byte count can exceed the high-water mark by a frame or during startup. A disconnected client gets fresh snapshots when it reconnects.

The cache check fills 16 keys, waits for expiry and measures the JavaScript heap after forced collection. The numbers are relative to the starting heap and can dip below zero as unrelated objects are collected. They do not represent total process memory.

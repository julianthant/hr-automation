# HR Automation for Windows

The Windows Forms host opens the local dashboard in WebView2. A normal launch uses 127.0.0.1:3838. Closing hides the app. Double-click the tray icon to restore it. Finish active work before choosing **Quit HR Automation**. Quit stops the server only if this app started it.

## Local staging

Use x64 Windows, the .NET Framework 4.8 compiler, x64 Node from `.nvmrc` with its adjacent LICENSE, and the root lockfile. Run `npm.cmd ci` with optional dependencies enabled on a fresh checkout. The build fetches the checksum-pinned WebView2 SDK from NuGet and renders the icon with the matching Playwright Chromium headless shell. These are build-machine requirements. From the root run

```powershell
npm.cmd run stage:desktop
npm.cmd run verify:desktop
```

The first command produces a new `dist\HR Automation` folder. The second copies it to a unique temporary path with spaces outside the repository and reports the verification directory. For a repeat build pass the same unused destination to both commands, for example `npm.cmd run stage:desktop -- "dist\Second build"` followed by `npm.cmd run verify:desktop -- "dist\Second build"`. The parent must exist. Staging refuses to replace an existing folder. Treat interrupted builds without a complete `runtime.tsv` as unusable.

The folder is for local evaluation only. It creates no installer or shortcut. Move the whole folder together. The entry point is `HRAutomation.exe`. The target needs x64 Windows, .NET Framework 4.8, the shared Microsoft Edge WebView2 Runtime and an available loopback port. Install or repair WebView2 separately if the host reports it missing. A partial copy requires a fresh complete folder. No checkout, system Node, Git, npm, tsx, build step, environment file or existing dashboard service is required. The staged host refuses an occupied port.

### Files and storage

`runtime.tsv` inventories the payload by SHA-256, length in bytes and relative path. `versions.json` records Node and external package versions. The command reports total file count and bytes including the manifest. The host checks file presence and length before launch. Verification recomputes hashes. The manifest is unsigned.

| Program files | Purpose |
| --- | --- |
| Host EXE, WebView2 Core, WinForms and x64 Loader DLLs, SDK notices | Native startup, embedded icon, WebView2 and tray |
| `node.exe` and Node license | x64 Node 26.1.0 with SQLite |
| `dist/dashboard`, `dist/desktop` | Single-page dashboard, icon, production server and worker including bundled JavaScript dependencies |
| `node_modules` and `src/services/capture/mobile.html` | Playwright runtime, PDF.js with worker, fonts and maps, PDF conversion, x64 Canvas and keyring bindings, mobile Capture assets |

Normal staged launches use the Windows local application data known folder under `HR Automation`. WebView2 stores its profile in `browser\WebView2`. The server and worker run in `profile`, with preferences under `profile\config\settings.json`, a separate `tracker`, default work files under `data` and host diagnostics in `logs`. No existing profile is imported. The redirected tracker keeps the existing saved-account access guard in force. Credentials and deployment configuration stay outside the application.

### Startup verification and automation

Run verification in an interactive Windows session with port 3988 free. The harness supplies a fresh temporary home, a System32-only PATH and no Node preloads. It loads the native bindings without opening the credential vault and runs the packaged worker with `--validate`. The host's `--verify` mode uses fresh WebView2 and tracker directories, connects to its own server, saves a synthetic preference, checks the hidden clock and live tray restore, then quits. Inspect `logs\startup.png`, `dashboard.png`, `verify.log` or `app-error.log` under the reported temporary verification profile. The harness also checks unchanged program files and simulates a missing binding in the temporary copy.

This exercises startup and registration only. It launches no workflow browser or HR job. Real automation separately needs the Chromium browser and headless shell matching the staged Playwright version (`playwright-core/browsers.json`), provisioned in Playwright's cache or via `PLAYWRIGHT_BROWSERS_PATH`. WebView2 serves the desktop UI only. Workflow-specific inputs, account access, enrollment and any configured Duo extension must be provisioned separately. This step does not set up Capture tunnels, provision browsers, migrate profiles, sign or distribute the app.

## Checkout-based development

Keep the development checkout and Node installation in place for this mode.

Use x64 Windows with .NET Framework 4.8, the WebView2 runtime, and x64 Node 26. Supply your operator configuration and private data separately. From the repository root in PowerShell run

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run setup
npm.cmd run build:dashboard
node windows/install.mjs
```

The installer downloads a pinned WebView2 SDK package from NuGet, checks its SHA-256 digest, builds the server and worker and compiles the host in the current user's local app data directory under `HR-Automation\development`. It adds a shortcut in Downloads. Quit any existing instance from its tray menu before updating. Never distribute the generated dashboard, browser profile or operator configuration.

Open **HR Automation** from Downloads.

## Development startup

The native loading screen opens on a cold start while the local server and WebView2 initialize. The app switches to the rendered dashboard without a fixed delay. If dashboard navigation fails, press Ctrl+R to retry. Restoring from the tray skips startup.

Run the compiled host with `--verify` to use a separate WebView2 profile and temporary tracker on port 3988. Use synthetic build inputs. Check `startup.png` and `verify.log` beside the verification executable. See the [production storage plan](../docs/engineering/repository-plan.md#5-separate-the-windows-application-operator-profile-and-work-files).

## Updating the development build

After changing branches or pulling new code, run the installation steps again before launching workflows. For backend edits run `npm.cmd run build:desktop-server` to rebuild both Node bundles and restart after active work finishes. The server requires `worker.mjs` beside it. Restore a missing worker with `npm.cmd run build:desktop-worker`. See the [runtime dependencies](../docs/engineering/workspaces.md#desktop-worker). For UI changes run `npm.cmd run build:dashboard`. The browser build runs without private values. To compile all outputs without installing a shortcut run `npm.cmd run build:desktop`.

## Measuring performance

Run `npm.cmd run bench:desktop` to alternate between TypeScript source and the compiled server with the same dashboard in Chromium. Each run uses a fresh tracker under `generated/.desktop-bench`, a separate loopback port and no HR submissions. For a release comparison, set `HRAUTO_BENCH_SOURCE` to the path of a trusted reference cli.ts in a sibling of src within this checkout. The script reports startup to the listening socket and Live indicator, a pair of workflow tab switches, server process CPU time and resident memory, and six seconds of idle server CPU and renderer task time. These measurements exclude workflow browsers. Run multiple times with the machine otherwise idle.

Run the installed executable with `--verify` to check the WebView in a separate profile on port 3988. It saves a local screenshot under `.screenshots/windows`, checks that the hidden clock stops and resumes, and writes results to `verify.log` next to the executable.

# HR Automation for Windows

This desktop host uses Windows Forms and WebView2. It runs the dashboard on 127.0.0.1:3838 and uses the current checkout for workflows and local data. Keep the checkout and Node installation in place.

Use x64 Windows with .NET Framework 4.8, the WebView2 runtime, and x64 Node 26. Supply your operator configuration and private data separately. From the repository root in PowerShell run

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run setup
npm.cmd run build:dashboard
node windows/install.mjs
```

The installer downloads a pinned WebView2 SDK package from NuGet, checks its SHA-256 digest, builds the server and worker and compiles the host in the current user's local app data directory under `HR-Automation\development`. It adds a shortcut in Downloads. Quit any existing instance from its tray menu before updating. Never distribute the generated dashboard, browser profile or operator configuration.

Open **HR Automation** from Downloads. Closing hides the app. Double-click the tray icon to restore it. Finish active work before choosing **Quit HR Automation**. Quit stops the server only if this app started it.

## Startup

The native loading screen opens on a cold start while the local server and WebView2 initialize. The app switches to the rendered dashboard without a fixed delay. If dashboard navigation fails, press Ctrl+R to retry. Restoring from the tray skips startup.

Run the compiled host with `--verify` to use a separate WebView2 profile and temporary tracker on port 3988. Use synthetic build inputs. Check `startup.png` and `verify.log` beside the verification executable. See the [production storage plan](../docs/engineering/repository-plan.md#5-separate-the-windows-application-operator-profile-and-work-files).

## Updating the development build

After changing branches or pulling new code, run the installation steps again before launching workflows. For backend edits run `npm.cmd run build:desktop-server` to rebuild both Node bundles and restart after active work finishes. The server requires `worker.mjs` beside it. Restore a missing worker with `npm.cmd run build:desktop-worker`. See the [runtime dependencies](../docs/engineering/workspaces.md#desktop-worker). For UI changes run `npm.cmd run build:dashboard`. The browser build runs without private values. To compile all outputs without installing a shortcut run `npm.cmd run build:desktop`.

## Measuring performance

Run `npm.cmd run bench:desktop` to alternate between TypeScript source and the compiled server with the same dashboard in Chromium. Each run uses a fresh tracker under `generated/.desktop-bench`, a separate loopback port and no HR submissions. For a release comparison, set `HRAUTO_BENCH_SOURCE` to the path of a trusted reference cli.ts in a sibling of src within this checkout. The script reports startup to the listening socket and Live indicator, a pair of workflow tab switches, server process CPU time and resident memory, and six seconds of idle server CPU and renderer task time. These measurements exclude workflow browsers. Run multiple times with the machine otherwise idle.

Run the installed executable with `--verify` to check the WebView in a separate profile on port 3988. It saves a local screenshot under `.screenshots/windows`, checks that the hidden clock stops and resumes, and writes results to `verify.log` next to the executable.

# HR Automation for Windows

The Windows Forms host opens the local dashboard in WebView2. A normal launch uses 127.0.0.1:3838. Closing hides the app. Double-click the tray icon to restore it. Finish active work before choosing **Quit HR Automation**. Quit stops the server only if this app started it.

## Local staging

Use x64 Windows, the .NET Framework 4.8 compiler, x64 Node from `.nvmrc` with its adjacent LICENSE, and the root lockfile. Run `npm.cmd ci` with optional dependencies enabled on a fresh checkout. On the build machine use `npx.cmd playwright install chromium` if the matching full browser and headless shell are missing. The desktop build fetches the checksum-pinned WebView2 SDK from NuGet and uses the shell to render the icon. Browser preparation and verification use local inputs. From the root run

```powershell
npm.cmd run stage:browser
npm.cmd run stage:desktop
npm.cmd run verify:desktop
```

The first command prepares or rechecks `dist\HR Automation Browsers\chromium-1228`. The second produces a new `dist\HR Automation` folder. The third copies both to a unique temporary path with spaces outside the repository and reports the verification directory. For a repeat app build pass the same unused destination to the last two commands, for example `npm.cmd run stage:desktop -- "dist\Second build"` followed by `npm.cmd run verify:desktop -- "dist\Second build"`. The parent must exist. Staging refuses to replace an existing app folder. Treat interrupted builds without a complete `runtime.tsv` as unusable.

The folder is for local evaluation only. It creates no installer or shortcut. Move the whole folder together. The entry point is `HRAutomation.exe`. The target needs x64 Windows, .NET Framework 4.8, the shared Microsoft Edge WebView2 Runtime and an available loopback port. Install or repair WebView2 separately if the host reports it missing. A partial copy requires a fresh complete folder. No checkout, system Node, Git, npm, tsx, build step, environment file or existing dashboard service is required. The staged host refuses an occupied port.

### Workflow browser

Keep these folders side by side when moving the build. The application occupies 156.3 MiB. The full browser adds 415.4 MiB once per revision, for 571.7 MiB before user data and WebView2. App updates sharing the same revision can reuse this folder. Leave older revisions available while earlier builds still use them.

```text
Local Apps\
  HR Automation\HRAutomation.exe
  HR Automation Browsers\chromium-1228\chrome-win64\chrome.exe
```

The staged launcher looks beside the app only when a workflow requests Chromium. An explicit `PLAYWRIGHT_BROWSERS_PATH` takes precedence using Playwright's path rules. Point it at a trusted root containing `chromium-1228` or unset it to use the sibling folder. To prepare a custom root, pass it to `stage:browser` and as the second argument after the app path to `verify:desktop`. No launch downloads binaries, searches system browsers or needs a default Playwright cache. Checkout launches keep Playwright's development defaults.

Playwright 1.61.1 uses Chrome for Testing 149.0.7827.55 on Windows x64. Staging checks the locked dependencies and Playwright's browser metadata. It copies only the verified `chrome-win64` tree from the build cache, excluding cache links, other browsers and profiles. An existing revision must verify before reuse. If preparation fails, restore a complete matching build cache or choose a fresh destination. If a workflow reports a missing or mismatched browser, check the override and restore the entire indicated revision from a verified build. Never rename an old revision to match.

Preparation and relocation verification check SHA-256 across all files. Launch checks the executable hash and every relative file name and length to keep the large DLLs off the startup path. Same-length damage to supporting files requires full verification. The [pins](../src/infra/browser/chromium.ts) cover sorted slash-separated relative paths, a tab, the lowercase file SHA-256 and a newline, hashed together with SHA-256. The launch check substitutes decimal byte lengths except for `chrome.exe`. Review a trusted clean browser tree and update both pins, revision, version and test expectations together on upgrades. These local checks do not establish publisher identity or replace release signing.

Both headed and hidden workflows use full Chromium. Hidden runs use Chromium's newer headless mode, avoiding a second shipped shell. Extension launches still require a persistent context and the Chromium channel. Duo Autopilot, its keys and enrollment are separate. Existing extension controls including `HR_AUTOMATION_DUO_EXTENSION_DIR` remain available. Never add an enrolled extension or profile to either package.

### Files and storage

`runtime.tsv` inventories the payload by SHA-256, length in bytes and relative path. `versions.json` records Node and external package versions. The command reports total file count and bytes including the manifest. The host checks file presence and length before launch. Verification recomputes hashes. The manifest is unsigned.

| Program files | Purpose |
| --- | --- |
| Host EXE, WebView2 Core, WinForms and x64 Loader DLLs, SDK notices | Native startup, embedded icon, WebView2 and tray |
| `Migrate.exe` and `dist/desktop/migrate.mjs` | Offline preview, explicit import and rollback of an untouched migration |
| `node.exe` and Node license | x64 Node 26.1.0 with SQLite |
| `dist/dashboard`, `dist/desktop` | Single-page dashboard, icon, production server and worker including bundled JavaScript dependencies |
| `node_modules` and `src/services/capture/mobile.html` | Playwright runtime, PDF.js with worker, fonts and maps, PDF conversion, x64 Canvas and keyring bindings, mobile Capture assets |

Normal staged launches use the Windows local application data known folder under `HR Automation`. WebView2 stores its profile in `browser\WebView2`. The server and worker run in `profile`, with preferences under `profile\config\settings.json`, a separate `tracker`, default work files under `workspace` and host diagnostics in `logs`. No existing profile is imported. The redirected tracker keeps the existing saved-account access guard in force. Credentials and deployment configuration stay outside the application.

### First launch and work files

The native loading screen opens the dashboard. You can browse the queue and history immediately. Choose **Finish setup** now or return to **Settings → General** later. Enter your timekeeper name for separations and I-9 checks. A configured deployment name also works. Account and Duo remain separate and optional for basic setup.

The workspace starts at `%LOCALAPPDATA%\HR Automation\workspace`. **Open folder** opens the saved location. **Change** uses the Windows picker. Choose a private, approved folder on a fixed local drive. Choose **Save changes** to apply it or **Discard changes** to keep your current settings. Cancelling the picker leaves your draft alone. Finish or cancel queued and active work before switching. If a folder is missing, linked, on a network drive, unwritable or conflicts with application storage, choose another folder. Failed changes keep the previous selection.

Changes apply to future work. **Existing files stay where they are.** Keep earlier locations available. Explicit deployment paths, migrated references and an existing retention workbook keep their locations. Review the workbook before any I-9 work. Subfolders are created as needed.

| Folder | Use |
| --- | --- |
| `Inputs\Rosters` | Optional rosters and new SharePoint downloads. Earlier tracker rosters remain searchable. |
| `Inputs\Documents` | Optional place to keep documents. Select files in place from here or elsewhere. |
| `Outputs\CRM Documents` | Onboarding folders by day and person, plus individual or batch CRM archives. |
| `Outputs\Reports` | Default new I-9 retention workbook. |
| `Outputs\Downloads` | Downloaded run JSON and log text. Open the folder from the confirmation toast. |

Browser-only development keeps the checkout defaults and standard downloads. Folder changes require the packaged Windows app. Keep the workspace separate from the application, private profile, tracker and browser sessions.

### Operator migration and recovery

Before the first staged launch, follow [Move an operator to the packaged Windows app](migration.md) if you want to import a legacy installation. Run `.\Migrate.exe preview $source` from the packaged folder with the absolute old project root. Apply requires a matching confirmation token and an unused destination. The separate history archive cannot start jobs. Keep the previous tracker, I-9 workbook and exports intact. The guide covers manual setup, conflicts, interruption, rollback and returning to a previous profile.

A regular startup creates or validates `profile\profile.json` version 1 before either Node entry resolves preferences. Existing settings remain in place. Updates never trigger migration.

### Runtime configuration

See the [configuration inventory](../docs/engineering/desktop-inputs.md) for settings, precedence and outstanding prerequisites. General accepts the operator name and optional hire end date fallback. Set `paths.i9ActionHistoryPath` and `paths.electionsCsv` in profile settings only when using the corresponding workflows. Supply credentials, provider keys and any SharePoint link outside settings through an approved runtime environment. The staged app uses no checkout roster names or default fiscal year. New roster downloads go to the workspace. Searches also include earlier tracker rosters.

### Startup verification and automation

Run verification in an interactive Windows session with port 3988 free. The harness supplies a fresh temporary home, a System32-only PATH and no Node preloads. It loads the native bindings without opening the credential vault and runs the packaged worker with `--validate`. A separate loopback probe checks missing and configured values, settings redaction, account isolation and the Capture assets without starting a job. Verification also rejects a missing mobile asset and a synthetic canary in the temporary copy. The host's `--verify` mode uses fresh WebView2 and tracker directories, connects to its own server, checks setup postponement, simulated picker cancel and selection, saves and reopens General, checks the hidden clock and live tray restore, then quits. Inspect `logs\startup.png`, `dashboard.png`, `verify.log` or `app-error.log` under the reported temporary verification profile. The harness also checks unchanged program files and simulates a missing binding in the temporary copy.

The harness starts WebView2 before copying Chromium. It checks missing assets, a mismatched Playwright revision and a missing ICU file in the relocated copy. Packaged Node imports the actual worker launcher with extension discovery disabled, checks the browser version, executable and profile paths, clicks a button on a local offline page and checks shutdown. It covers ephemeral and persistent headless contexts. Persistent workflow profiles live under the writable `browser` directory apart from WebView2. Playwright disposable profiles and extension scratch files use user temporary storage.

The isolated migration probe runs the relocated command with `--isolated` in a fresh synthetic Windows home, including a Unicode source path. It checks open database rejection, read-only preview, explicit import, duplicate refusal, rollback and worker precedence. The check leaves its isolated copy and diagnostics under the reported temporary path. It does not test live HR workflows, authentication, extension enrollment, Capture tunnels, production migration, installation or distribution.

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

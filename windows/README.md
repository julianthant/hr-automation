# HR Automation for Windows

The Windows Forms host opens the local dashboard in WebView2. A normal launch uses 127.0.0.1:3838. Closing hides the app. Double-click the tray icon to restore it. Finish active work before choosing **Quit HR Automation**. Quit stops the server only if this app started it.

For operator setup, start with the [installer](#offline-installer), then [first launch](#first-launch-and-work-files), [Account and Duo](#optional-account-and-duo), and [inputs and outputs](#use-inputs-and-find-outputs). For failures, use [troubleshooting](#troubleshooting). Developers can use [local staging](#local-staging) or a [checkout](#checkout-based-development). These are evaluation builds, not a newly approved release.

## Offline installer

This is an unsigned local evaluation build. Obtain `HR Automation Setup.exe` and its SHA-256 through a trusted channel. Check the hash with `Get-FileHash` and follow your organization's software rules. Stop if Windows or organizational policy blocks the installer. Do not disable protections.

1. Use your normal account on x64 Windows with .NET Framework 4.8 and Microsoft Edge WebView2 Runtime already installed. Have support provision missing prerequisites separately. Setup checks Framework and WebView2 registration. The host checks WebView2 availability at launch. Keep port 3838 free for the dashboard.
2. Allow at least 610 MiB free for a new installation plus user data and the installer. Use separate writable Windows Local AppData and Downloads folders on fixed local drives without links. Finish work and quit HR Automation from the tray. Close its workers, browser and migration tool. Keep them closed during setup.
3. Double-click **HR Automation Setup.exe** and confirm. No admin rights, checkout, Node installation, internet connection or setup script are needed. Open **HR Automation** in Downloads using the name in the completion message. An earlier shortcut keeps its name and setup chooses a numbered name if necessary. Setup creates no Desktop shortcut.
4. Follow [First launch and work files](#first-launch-and-work-files). For an optional legacy import, read [migration](migration.md) **before launching**. Setup leaves the profile alone. It never migrates, starts a job or downloads updates.

### Maintain an installation

Keep the trusted offline installer. Finish work and quit before each operation. Use the same Windows account throughout.

| Action | What to do |
| --- | --- |
| Update or repair | Run the desired installer and choose **Yes**. Setup checks files and reuses an intact build or prepares a fresh copy. A missing launcher, registration or shortcut can be restored. Changed shortcuts stay in place. A conflicting launcher, ownership record or registration requires support. |
| Roll back | Run setup and choose **No**, or run `& "$env:LOCALAPPDATA\Programs\HR Automation\HR Automation.exe" --rollback`. Setup selects the most recent intact different build and checks its browser. Repeat to switch back. Profile, tracker and workspace changes are never undone. Only switch between builds compatible with the existing data. |
| Uninstall | Use **Settings → Apps → Installed apps → HR Automation → Uninstall**, or run `& '.\HR Automation Setup.exe' --uninstall` from the installer directory. Confirm removal. Only files matching installation receipts are eligible. The current shortcut and per-user registration are removed only if still owned. |
| Reinstall | Run the complete installer again. The program folder retains a small `install.state` ownership record. Changed and additional files remain. The app resumes using the same account's profile, tracker, browser sessions and workspace. Setup never opens the credential vault. |
| Interrupted operation | Quit any running components and rerun the same installer. A first install stays inactive until complete. An unfinished update keeps the previous selection. Finish an interrupted uninstall before reinstalling. A locked or redirected path, damaged receipt or unrecognized folder requires review. Preserve all files and seek support. Never promote an incomplete folder or delete a tree to clear an error. |

### Build and verify locally

Use [local staging](#local-staging) first. From the repository root run

```powershell
npm.cmd run build:installer
npm.cmd run verify:installer
```

The builder prints the installer digest and creates `dist\Installer\HR Automation Setup.exe` in a new directory. Both commands take an optional staged application directory and browser root in that order. The builder accepts a third argument for an unused output directory with an existing parent. The builder checks the release list, runtime hashes, Node version and binary, Playwright revision and pinned browser. The .NET Framework compiler embeds the catalog, compressed files, launcher and checksums. No deployment values or user folders are build inputs.

Verification compiles a separate console fixture with simulated known folders, prerequisite failures and file-backed registration. Its launcher uses the staged host's isolated verification mode. The Windows shortcut uses the real shell API against the temporary directory only. Run in an interactive session with port 3988 free and several GiB of temporary space. The probe leaves its synthetic home and installers for inspection. It exercises two builds, a corrupted package, links, activity, interruptions, browser reuse, repair, rollback, uninstall and reinstall. Keep running `verify:desktop` separately for the full staging probes.

### Storage and recovery boundaries

Windows resolves Local AppData and Downloads. Under `%LOCALAPPDATA%\Programs\HR Automation`, the small launcher reads the selection in `install.state`. Each `set-…` contains one or more immutable `app-…` builds with the [staged layout](#files-and-storage) and a sibling `HR Automation Browsers\chromium-…`. For manual migration use the active app folder. The first release row in the state file gives the set ID, app ID and catalog hash. Leave this metadata unchanged.

Setup serializes changes, checks running components, verifies SHA-256 before switching and publishes the selection by file replacement. Old builds and browser revisions remain available until uninstall. Allow another 157 MiB per build and 416 MiB for a new or damaged browser. Never put work files under Programs. Setup uses new names for staging and only removes matching files and empty directories. Early failures can leave unreferenced staging files. Removal from Installed apps runs a small temporary copy of the launcher so it can delete the installed one. Preserve uncertain leftovers for review. Avoid concurrent edits to setup paths. Checksums detect damage and do not authenticate the publisher or defend against malicious changes by the same account.

**Before distribution**, review Chromium provenance, licenses, third-party notices and servicing, sign the installer and executables, and test approved prerequisite delivery. On an offline clean x64 PC and a second standard account, verify real known folders, Downloads collisions, Installed apps registration and removal, missing and broken WebView2, launch and tray restore, occupied port, permissions, disk exhaustion, recovery after interruption, browser revision changes, upgrade and rollback with compatible synthetic data. Recheck profile recovery and workflow-specific prerequisites separately. Local verification makes no changes to actual registration and does not establish readiness for HR work.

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

Keep these folders side by side when moving the build. The application occupies 155.0 MiB. The full browser adds 415.4 MiB once per revision, for 570.4 MiB before user data and WebView2. App updates sharing the same revision can reuse this folder. Leave older revisions available while earlier builds still use them.

```text
Local Apps\
  HR Automation\HRAutomation.exe
  HR Automation Browsers\chromium-1228\chrome-win64\chrome.exe
```

The staged launcher looks beside the app only when a workflow requests Chromium. An explicit `PLAYWRIGHT_BROWSERS_PATH` takes precedence using Playwright's path rules. Point it at a trusted root containing `chromium-1228` or unset it to use the sibling folder. To prepare a custom root, pass it to `stage:browser` and as the second argument after the app path to `verify:desktop`. No launch downloads binaries, searches system browsers or needs a default Playwright cache. Checkout launches keep Playwright's development defaults.

Playwright 1.61.1 uses Chrome for Testing 149.0.7827.55 on Windows x64. Staging checks the locked dependencies and Playwright's browser metadata. It copies only the verified `chrome-win64` tree from the build cache, excluding cache links, other browsers and profiles. An existing revision must verify before reuse. If preparation fails, restore a complete matching build cache or choose a fresh destination. If a workflow reports a missing or mismatched browser, check the override and restore the entire indicated revision from a verified build. Never rename an old revision to match.

Preparation and relocation verification check SHA-256 across all files. Launch checks the executable hash and every relative file name and length to keep the large DLLs off the startup path. Same-length damage to supporting files requires full verification. The [pins](../packages/browser/src/chromium.ts) cover sorted slash-separated relative paths, a tab, the lowercase file SHA-256 and a newline, hashed together with SHA-256. The launch check substitutes decimal byte lengths except for `chrome.exe`. Review a trusted clean browser tree and update both pins, revision, version and test expectations together on upgrades. These local checks do not establish publisher identity or replace release signing.

Both headed and hidden workflows use full Chromium. Hidden runs use Chromium's newer headless mode, avoiding a second shipped shell. Extension launches still require a persistent context and the Chromium channel. Duo Autopilot, its keys and enrollment are separate. Existing extension controls including `HR_AUTOMATION_DUO_EXTENSION_DIR` remain available. Never add an enrolled extension or profile to either package.

### Files and storage

`runtime.tsv` inventories the payload by SHA-256, length in bytes and relative path. `versions.json` records Node and external package versions. The command reports total file count and bytes including the manifest. The host checks file presence and length before launch. Verification recomputes hashes. The manifest is unsigned.

| Program files | Purpose |
| --- | --- |
| Host EXE, WebView2 Core, WinForms and x64 Loader DLLs, SDK notices | Native startup, embedded icon, WebView2 and tray |
| `Migrate.exe` and `dist/desktop/migrate.mjs` | Offline preview, explicit import and rollback of an untouched migration |
| `node.exe` and Node license | x64 Node 26.1.0 with SQLite |
| `dist/dashboard`, `dist/desktop` | Single-page dashboard, icon, production server and worker including bundled JavaScript dependencies |
| `node_modules` | Playwright runtime, PDF.js with worker, fonts and maps, PDF conversion and x64 Canvas and keyring bindings |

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

### Optional Account and Duo

Basic setup, General, and browsing queue history do not require an account or Duo enrollment. Do not enter real credentials during an evaluation.

Open **Settings → Account** to inspect availability. In the current packaged app, the redirected tracker blocks saved-account access. **Account unavailable** and disabled account controls are expected even in an updated build. Do not remove the tracker override, copy a credential vault, or move a profile to bypass this guard. Ask support to provision an approved process environment if a later authorized workflow needs SSO credentials. Restart after environment changes. See the [runtime configuration inventory](../docs/engineering/desktop-inputs.md) for the supported inputs.

Where account management is available in a supported Windows checkout, **Save account** stores credentials in Windows Credential Manager. Enter both username and password to change accounts. A blank password preserves an existing Windows-saved password. **Remove account** can expose environment credentials again. Account changes apply at the next UCPath sign-in; they do not sign out existing sessions.

**Set up Duo** or **Manage Duo** opens the organization's Duo portal. It is separate from General setup and requires an authorized account. Approve sign-ins on your own device. The displayed last completed step is local history, not proof that enrollment or the next sign-in will succeed. Manual approval remains available. Automated enrollment, WebAuthn credentials, and extensions need separate approved provisioning; never copy them from another operator or include them in a build.

### Use inputs and find outputs

1. Save General, reopen it, and confirm the operator name and workspace. For a synthetic walkthrough, use `Example Operator` and an empty private local folder. Leave the optional hire end date blank unless the workflow needs an approved fallback. Saving General does not authorize a transaction.
2. Put synthetic documents in `Inputs\Documents` and select them through the workflow's file picker. Merely copying files into the workspace does not enqueue or import them. Rosters belong in `Inputs\Rosters`; confirm the required format for the selected workflow before use.
3. Before I-9 work, have support confirm both the Action History input and the authoritative retention output workbook. They are different files. Before Kronos Paycodes, confirm the campaign's election CSV and business rules. A folder selection does not supply these inputs. See [required inputs and precedence](../docs/engineering/desktop-inputs.md).
4. Use **Open folder** in General to inspect the saved workspace. Find new outputs in the folders listed above. For a run JSON or log download, use the confirmation toast to open its destination. An empty output folder is normal before an export. Review the run result before treating a file as complete.

Keep work files and exports private. They can contain employee data, logs, and identifiers. Do not attach them to public issues. A workspace change affects future defaults only; deployment overrides and migrated workbook references can send output elsewhere. Keep earlier folders available and ask support to resolve unexpected destinations before repeating work.

### Operator migration and recovery

Before the first staged launch, follow [Move an operator to the packaged Windows app](migration.md) if you want to import a legacy installation. Run `.\Migrate.exe preview $source` from the packaged folder with the absolute old project root. Apply requires a matching confirmation token and an unused destination. The separate history archive cannot start jobs. Keep the previous tracker, I-9 workbook and exports intact. The guide covers manual setup, conflicts, interruption, rollback and returning to a previous profile.

A regular startup creates or validates `profile\profile.json` version 1 before either Node entry resolves preferences. Existing settings remain in place. Updates never trigger migration.

### Runtime configuration

See the [configuration inventory](../docs/engineering/desktop-inputs.md) for settings, precedence and outstanding prerequisites. General accepts the operator name and optional hire end date fallback. Set `paths.i9ActionHistoryPath` and `paths.electionsCsv` in profile settings only when using the corresponding workflows. Supply credentials, provider keys and any SharePoint link outside settings through an approved runtime environment. The staged app uses no checkout roster names or default fiscal year. New roster downloads go to the workspace. Searches also include earlier tracker rosters.

### Startup verification and automation

Run verification in an interactive Windows session with port 3988 free. The harness supplies a fresh temporary home, a System32-only PATH and no Node preloads. It loads the native bindings without opening the credential vault and runs the packaged worker with `--validate`. A separate loopback probe checks missing and configured values, settings redaction, account isolation and the dashboard entry page without starting a job. Verification also rejects a missing dashboard entry page and a synthetic canary in the temporary copy. The host's `--verify` mode uses fresh WebView2 and tracker directories, connects to its own server, checks setup postponement, simulated picker cancel and selection, saves and reopens General, checks the hidden clock and live tray restore, then quits. Inspect `logs\startup.png`, `dashboard.png`, `verify.log` or `app-error.log` under the reported temporary verification profile. The harness also checks unchanged program files and simulates a missing binding in the temporary copy.

The harness starts WebView2 before copying Chromium. It checks missing assets, a mismatched Playwright revision and a missing ICU file in the relocated copy. Packaged Node imports the actual worker launcher with extension discovery disabled, checks the browser version, executable and profile paths, clicks a button on a local offline page and checks shutdown. It covers ephemeral and persistent headless contexts. Persistent workflow profiles live under the writable `browser` directory apart from WebView2. Playwright disposable profiles and extension scratch files use user temporary storage.

The isolated migration probe runs the relocated command with `--isolated` in a fresh synthetic Windows home, including a Unicode source path. It checks open database rejection, read-only preview, explicit import, duplicate refusal, rollback and worker precedence. The check leaves its isolated copy and diagnostics under the reported temporary path. It does not test live HR workflows, authentication, extension enrollment, production migration, installation or distribution.

## Troubleshooting

Finish or reconcile active work before restarting, repairing, or switching builds. Closing the window only hides it; use the tray's **Quit HR Automation**. Preserve the data directory and work files when a failure is unclear.

| Symptom | Next action |
| --- | --- |
| Installer blocked or missing .NET/WebView2 | Stop and ask support to provide approved prerequisites or software approval. Do not disable Windows protections. |
| Startup reports an occupied port | Check for an existing HR Automation tray icon and restore that instance. Have support identify any other listener on port 3838. Do not terminate an unknown process. |
| Loading screen or navigation failure | Retry with Ctrl+R. If it persists, record the message and app version, then quit safely. For packaged launches, inspect `%LOCALAPPDATA%\HR Automation\logs\app-error.log` if present. Review and redact diagnostics before sharing privately with support. |
| Workspace unavailable or save rejected | Choose an existing writable folder on a fixed local drive, separate from program, profile, tracker, and browser storage. Finish or cancel queued and active work first. Save and reopen General to confirm the result. |
| Folder controls absent | Open the packaged Windows app. Browser-only development cannot manage the native workspace. |
| Account unavailable | Follow [Account and Duo](#optional-account-and-duo). An updated packaged build does not remove the tracker guard. |
| Configuration fault | Preserve the settings file privately and use the dashboard's **Repair settings** path. Review the proposed repair before confirming. Do not delete the tracker or reset the profile. |
| Browser missing or mismatched | Restore the complete matching [workflow browser](#workflow-browser) payload and check any explicit browser-path override. Renaming an older revision does not repair it. |
| Input missing or output appears elsewhere | Check the selected file, deployment overrides, and migrated references against [inputs and outputs](#use-inputs-and-find-outputs). Do not create a replacement retention workbook without reconciliation. |
| Upgrade or migration interrupted | Follow [installation recovery](#maintain-an-installation) or [migration recovery](migration.md#recovery). Preserve partial folders and receipts. Do not overlay profiles. |
| Task interrupted or outcome uncertain | Review queue history and available evidence before retrying. A restart, rollback, or restored profile cannot undo an external submission. Have the outcome reconciled before resubmitting. |

## Step 15B verification limits

The operator instructions were checked against the desktop host, General and Account components, account guards, and runtime configuration. This documentation update does not establish Windows installation or workflow readiness. The current editing host is macOS; no real accounts or HR systems were used.

On an isolated Windows evaluation account, use only synthetic inputs. Follow the installer and first-launch steps, postpone Account and Duo, save `Example Operator`, cancel a workspace selection, then save and reopen a fresh local workspace. Check Explorer opening, tray hide/restore, and quit. Use the [isolated desktop harness](#startup-verification-and-automation) for synthetic API, browser, and migration coverage. Use the [installer harness](#build-and-verify-locally) for repair, rollback, and uninstall/reinstall. Do not infer a pass from these instructions: record each actual result and preserve failure diagnostics.

Still outstanding: native picker and Explorer behavior, clean-machine prerequisites, installer recovery, upgrades and retained data, migration on Windows, and the synthetic harness runs for this revision. Saved credentials, SSO, Duo enrollment, and live workflow outcomes are outside this no-account verification. Tests, lint, and typechecking remain CI-only; CI requires a separately authorized push. Step 15C owns the fresh-checkout documentation review and full Step 15 checkpoint.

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

The checkout development script downloads a pinned WebView2 SDK package from NuGet, checks its SHA-256 digest, builds the server and worker and compiles the host in the current user's local app data directory under `HR-Automation\development`. It writes `HR Automation.lnk` in Downloads. Avoid running it over an installed shortcut. Quit any existing instance from its tray menu before updating. Never distribute the generated dashboard, browser profile or operator configuration.

Open **HR Automation** from Downloads.

## Development startup

The native loading screen opens on a cold start while the local server and WebView2 initialize. The app switches to the rendered dashboard without a fixed delay. If dashboard navigation fails, press Ctrl+R to retry. Restoring from the tray skips startup.

Run the compiled host with `--verify` to use a separate WebView2 profile and temporary tracker on port 3988. Use synthetic build inputs. Check `startup.png` and `verify.log` beside the verification executable. See the [production storage plan](../docs/engineering/repository-plan.md#5-separate-the-windows-application-operator-profile-and-work-files).

## Updating the development build

After changing branches or pulling new code, run the installation steps again before launching workflows. For backend edits run `npm.cmd run build:desktop-server` to rebuild both Node bundles and restart after active work finishes. The server requires `worker.mjs` beside it. Restore a missing worker with `npm.cmd run build:desktop-worker`. See the [runtime dependencies](../docs/engineering/workspaces.md#desktop-worker). For UI changes run `npm.cmd run build:dashboard`. The browser build runs without private values. To compile all outputs without installing a shortcut run `npm.cmd run build:desktop`.

## Measuring performance

Run `npm.cmd run bench:desktop` to alternate between TypeScript source and the compiled server with the same dashboard in Chromium. Each run uses a fresh tracker under `generated/.desktop-bench`, a separate loopback port and no HR submissions. For a release comparison, set `HRAUTO_BENCH_SOURCE` to the path of a trusted reference cli.ts within this checkout. The default is `apps/server/src/cli.ts`. The script reports startup to the listening socket and Live indicator, a pair of workflow tab switches, server process CPU time and resident memory, and six seconds of idle server CPU and renderer task time. These measurements exclude workflow browsers. Run multiple times with the machine otherwise idle.

Run the installed executable with `--verify` to check the WebView in a separate profile on port 3988. It saves a local screenshot under `.screenshots/windows`, checks that the hidden clock stops and resumes, and writes results to `verify.log` next to the executable.

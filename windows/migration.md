# Move an operator to the packaged Windows app

Migration is optional. A normal launch or update creates or reuses the local profile without looking for an old installation. The server and worker check version 1 in `profile\profile.json` before reading settings. A missing settings file still means defaults. An unsupported version stops startup. Never downgrade a version number by hand.

For a new operator with no legacy data, skip migration and follow [first launch](README.md#first-launch-and-work-files). To evaluate migration without real accounts, use the [isolated synthetic harness](README.md#startup-verification-and-automation), not an existing operator installation. Windows execution remains unverified for this documentation revision.

## Before first launch

1. Keep the complete old installation and its work files on approved private storage. Use the Windows account that owns them. Review deployment overrides separately, including any redirected tracker or workbook. For settings and run history the tool reads the selected installation's `.tracker` and `config\settings.json`. It does not load the old environment. If your active tracker is elsewhere, stop and reconcile it first.
2. Finish outstanding tasks and approvals. Quit both apps from the tray, shut down servers and workers and close the browser sessions and spreadsheets. Keep them closed throughout migration. Confirm that the packaged app folder, source and Windows local application data directory for HR Automation are separate.
3. Use an unused destination. The tool refuses **any** existing `%LOCALAPPDATA%\HR Automation` directory, even after one clean launch. See recovery below before switching an existing profile. Allow space for two copies of the selected data and sufficient memory to inspect the tracker.
4. From PowerShell in the trusted packaged app folder, choose an absolute local source directory. Use the old project root. Substitute your own path and omit a trailing slash.

```powershell
$source = 'D:\Old HR Automation'
.\Migrate.exe preview $source
```

Preview reads the source and checks the destination without writing files. It reports counts and presence flags and gives a confirmation token. It checks the usual UKG session names in the Windows home folder, the development host's Profile directory and common browser directories in the source. It does not open browser contents. Keep the preview private. Recheck your source selection and the manual steps below. To cancel, stop here.

## Apply and review

Only if the preview matches your intent, reuse the same source and paste its token when prompted.

```powershell
$token = Read-Host 'Preview token'
.\Migrate.exe apply $source $token
```

The executable uses the adjacent packaged Node and migration bundle. No system Node, source tooling or network service is needed. It rechecks the selection and writes an independent backup of the **import payload** under `%LOCALAPPDATA%\HR Automation Migration <id>\backup`. It checks the exact file set and SHA-256 hashes against the selected data before staging, then checks both copies and the source again. One directory rename publishes the new profile and tracker. Keep the recovery directory private alongside the original installation. The backup cannot replace the original tracker, documents or evidence.

| Area | What to verify before any HR work |
| --- | --- |
| Preferences | Review the operator, annual dates, display and tuning in `profile\config\settings.json`. Only schema-valid fields transfer. Reapply approved service URLs and feature flags separately. Recheck [deployment precedence](../docs/engineering/desktop-inputs.md). |
| History | `tracker\legacy\history.jsonl` is an offline archive of terminal summaries from the last row per workflow, item and run, supplemented by SQLite runs and tasks. Each line has workflow, status, timestamp, hashed item identifier and a UUID or hashed run identifier. Deletion records suppress matching runs. Keep it private. The dashboard starts with an empty queue. Use the original installation for full details, attachments, logs, session evidence and audit records. No tasks, input payloads, approvals, commands or retry state transfer. Never resubmit an old task without independently checking its outcome. |
| Workbooks and rosters | Confirm the authoritative I-9 retention workbook **before running I-9**. An existing default workbook or an explicit setting retains its absolute location. Check `I9_CHECK_TRACKER_PATH` separately. A missing workbook could cause a new workbook to be created later. Action History relative references resolve from the old `data\rosters`. Election CSV references resolve from the old root. Review missing files, legacy implicit filenames and environment overrides manually. Roster counts cover `data\rosters`, `.tracker\rosters` and `.tracker\sharepoint`. Supply current approved rosters in the selected workspace’s `Inputs\Rosters` folder separately. |
| Outputs | Existing files stay put. Explicit report, download and onboarding directories retain absolute references. Unconfigured destinations use the [workspace](README.md#first-launch-and-work-files) for future exports. Changing the workspace in General leaves migrated absolute references intact. Keep referenced locations available. Verify access before use. |
| Access | Sign in again and provision approved credentials, provider configuration, enrollment and any required extensions separately. The redirected tracker still blocks saved-account access. Never copy cookies, sessions, credentials, private tables, caches or environment files. |

## Recovery

- **Invalid or busy source.** Check settings syntax, local fixed-drive paths, permissions and free space. Links, aliases, traversal, ambiguous paths and conflicting file types are refused. Use the current typed JSONL layout and a clean schema 23 tracker up to 1 GiB if a database exists. The launcher holds an exclusive read handle while the tool validates an in-memory image. It rejects SQLite WAL, SHM and journal files, locks, incomplete compaction and unresolved work. Never delete sidecars, edit task states, copy an open database or force a checkpoint. Have the source owner resolve pending work and verify a clean shutdown before another preview. If uncertain, keep the original intact and seek support.
- **Interrupted or changed inputs.** If the destination is absent, preserve any recovery folders. Preview again and explicitly apply the new token. Each attempt uses a fresh folder. Never promote a partial backup or `ready` folder. If the destination exists, publication may have completed. Compare `profile\profile.json` with the matching backup and review the profile before proceeding. No automatic continuation occurs.
- **Undo before launch.** With the apps closed, run `.\Migrate.exe rollback $token`. The tool checks the original token, the complete backup and the untouched published files. It renames the entire imported directory to `withdrawn` beside the backup. It refuses changes, extra files or a collision. The original installation remains available. Rerun preview before any new migration.
- **Already launched, existing profile or rollback refused.** Keep every directory intact. With all work reconciled and all processes stopped, have the operator or support preserve the entire existing HR Automation data directory by renaming it to an unused private sibling on the same volume. Verify the preserved contents. To return to a previously preserved profile, restore that whole directory to its original unused name with a compatible app. Never overlay directories or switch profiles with unresolved work. Separately reconcile changes to shared workbooks and outputs. Restoring a profile cannot undo external actions.
- **Startup metadata damaged.** Preserve the whole directory. Restore matching verified metadata with the apps closed or recover the complete profile with support. A malformed settings file uses the dashboard's existing explicit repair path. Never reset unrelated data to bypass a validation failure.

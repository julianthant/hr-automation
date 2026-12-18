# Dashboard component and design map

Use this map to find the owner of a view, choose a reusable control and review a change. Update it with TSX additions, moves, removals and changes to state, interaction or layout. The [component index](#component-index) covers source files. Start below for what actually renders.

## Choose a surface

[main.tsx](../../apps/dashboard/src/main.tsx) installs operator request authentication before mounting `DashboardApp` in [App.tsx](../../apps/dashboard/src/App.tsx). The error boundary wraps the toast host and [workflow registry](../../apps/dashboard/src/lib/workflows-context.tsx). The registry gates the workspace. `DashboardApp` supplies settings, and `App` supplies operation scope, tooltips, the launch controller and drawer state.

| Production surface | Owner and composition |
| --- | --- |
| Workspace | [TopBar](../../apps/dashboard/src/components/navigation/TopBar.tsx) exports `WorkspaceRail` and `DayPicker`. The rail remembers its collapsed state, hosts search and notifications, and puts setup, Settings, SharePoint and the session portal in the footer. [WorkflowRail](../../apps/dashboard/src/components/navigation/WorkflowRail.tsx) renders workflow groups, counts, selection and start buttons. Keep the sample user, shortcut icon and explorer out of the rail. |
| Overview | [OverviewPanel](../../apps/dashboard/src/components/overview/OverviewPanel.tsx) replaces the queue and detail split. It summarizes the selected day from workflow and failure counts. Picking a row returns to that workflow. It shares `DayPicker` with queue options. |
| History search | The rail opens a Radix dialog. [SearchBar](../../apps/dashboard/src/components/navigation/SearchBar.tsx) owns query, filter, highlight and a snapshot of recent top-level runs. Actions and workflows match locally. All and Runs query history after 250 ms for a nonempty term. [SearchResults](../../apps/dashboard/src/components/navigation/SearchResults.tsx) renders grouped listbox options. Choosing a run routes by workflow, date and item ID. |
| Queue | [QueuePanel](../../apps/dashboard/src/components/queue-panel/QueuePanel.tsx) projects and groups rows, filters by status and handles selection keys. Options contain date, sort and reset. Top-level options also contain `StatPills`, attention grouping and bulk controls supplied by App. [QueueRows](../../apps/dashboard/src/components/queue-panel/QueueRows.tsx) switches to measured virtual rows above 80 items. Preserve stable keys, selection scrolling and the missing-item guard. See [row comparisons](#compare-related-views). |
| Run details | [LogPanel](../../apps/dashboard/src/components/log-panel/LogPanel.tsx) builds the subject, status, workflow fields, failure and approval banners and per-attempt slots. [LogStream](../../apps/dashboard/src/components/log-panel/LogStream.tsx) renders Logs and Screenshots plus eligible Preview, View Data and Edit Data tabs. `Events` is a log category. Log search filters this stream locally. Keep category, maximize, search and export in the header. The footer holds attempt controls and auto-scroll. |
| Run timeline | [StepPipeline](../../apps/dashboard/src/components/log-panel/StepPipeline.tsx) turns display steps and durations into a horizontal sequence. Authentication children share one stage. A trailing `+` marks a partial duration. Focus or hover reveals a **downward** detail card with substeps. The final two cards align to the end except for the first stage, which always opens from the start. These focusable groups have no jump action. |
| Evidence | [ScreenshotsPanel](../../apps/dashboard/src/components/log-panel/ScreenshotsPanel.tsx) uses the selected item and run. [OperationScreenshotsPanel](../../apps/dashboard/src/components/log-panel/OperationScreenshotsPanel.tsx) also serves the sorted batch preview when no member is selected. `ScreenshotLightbox` wraps [MediaLightbox](../../apps/dashboard/src/components/shared/MediaLightbox.tsx). Keep the source, ordinal and navigation together. |
| Sessions | [TerminalDrawer](../../apps/dashboard/src/components/terminal-drawer/TerminalDrawer.tsx) portals its trigger and `AddWorkerButton` into the rail. It shows connection, session and browser health summaries from `useSessions` and App, and mounts `useClock` only while open. [WorkflowBox](../../apps/dashboard/src/components/terminal-drawer/WorkflowBox.tsx) owns the instance stop, browser tile context menu, recovery and screenshot dialog. `BrowserChip` is outside this render path. |
| Keyboard help | [ShortcutsGuide](../../apps/dashboard/src/components/navigation/ShortcutsGuide.tsx) and Settings → Keyboard use [ShortcutList](../../apps/dashboard/src/components/shared/ShortcutList.tsx). Check advertised shortcuts against the owning handlers. |

### Settings

[SettingsDialog](../../apps/dashboard/src/components/settings/SettingsDialog.tsx) is a full-window dialog with [SettingsNav](../../apps/dashboard/src/components/settings/SettingsNav.tsx) and a separately scrolling body. [useSettings](../../apps/dashboard/src/components/hooks/useSettings.ts) owns the open visit, target, saved state and notification preferences. The dialog remembers section scroll positions and focuses search and setup targets. Reuse [SettingsField](../../apps/dashboard/src/components/settings/SettingsField.tsx) for section heads, cards, labeled fields and switches.

- **General** scopes the timekeeper and annual job end date draft to loaded settings. Saving also applies the pending workspace selection and notification preferences. Discard resets them together. Browser permission is a separate request. [WorkspaceField](../../apps/dashboard/src/components/settings/WorkspaceField.tsx) also supplies one rail action when packaged setup lacks a timekeeper or available workspace, and a link from affected launch errors to General.
- **Account** renders independently of the General read. [AccountSettings](../../apps/dashboard/src/components/settings/AccountSettings.tsx) reads UCPath status, holds local username, password visibility and autofill drafts, and saves or removes separately. The password starts blank. Never load a stored password into the form. [DuoSetup](../../apps/dashboard/src/components/settings/DuoSetup.tsx) shows sign-in history status and links to device management.
- **Keyboard** reads the [shortcut reference](../../packages/domain/src/settings/reference.ts). Keep the three-section navigation. `AiAssistSection` and `ReferencePanels` have no production import.

### Launch and review

[RunLauncher](../../apps/dashboard/src/components/run-modal/RunLauncher.tsx) captures the focused element and keys the dialog by workflow and source. App supplies the same opener to rail, search and queue and through [launch context](../../apps/dashboard/src/components/run-modal/run-launch-context.ts) to [rerun](../../apps/dashboard/src/components/shared/RetryButton.tsx). [LaunchLayout](../../apps/dashboard/src/components/run-modal/LaunchLayout.tsx) owns the workflow picker for new runs, stage navigation, scrolling form, busy state, footer and focus return.

| Path | Keep with the owner |
| --- | --- |
| Typed input | `InputRunPanel` previews parsed entries. `RunSettingsMenu` shows browser and run options. `ConfigureRun` owns Input → Start, with Steps appended for a custom selection. Reruns use Steps → Start and resolve an exact source attempt. Keep the final plan, repeat acknowledgement and token checked by the [server](../../apps/server/src/http/routes/run-launch.ts). |
| Upload | [RunModal](../../apps/dashboard/src/components/run-modal/RunModal.tsx) uses Input → Start inside the launcher, with file selection, roster controls, `DuplicateBanner`, progress and `WorkerStepper` where applicable. App opens the separate reupload dialog with the session and previous run. Preserve file ownership, pending locks and the General handoff. |
| OCR | App supplies [OcrReviewPrepProvider](../../apps/dashboard/src/components/ocr/OcrReviewPane.tsx) around the Preview toolbar and body for preparation entries. Pair and multi-pair views share `PrepReviewPageLayout`. Person sections, empty pages and failed pages have their own layouts. Keep record-specific warnings, retry, discard and approval beside the evidence. |

### Feedback and recovery

- [NotificationBell](../../apps/dashboard/src/components/navigation/NotificationBell.tsx) merges the [live feed](../../apps/dashboard/src/lib/notifications.ts), inbox history and date-scoped failures. It keeps last successes by scope, filters All or Unread and category, and tracks read overrides and dismissals. Preserve the load error alongside retained results. Distinguish loading, no notifications, no unread items and no matches.
- [notify.ts](../../apps/dashboard/src/lib/notify.ts) owns the Base UI toast manager, title deduplication for ordinary unkeyed notices and timeouts. [Toaster](../../apps/dashboard/src/relay/Toaster.tsx) limits the stack to three. Errors use `alert`, other notices use `status`. Defaults are 12 seconds for errors, no timeout for loading and 3 seconds otherwise. [Queue transitions](../../apps/dashboard/src/lib/queue-notifications.ts) override completion and failure to 5 and 8 seconds. Review readiness goes to the feed without a toast. Desktop alerts depend on preferences and permission.
- The workflow registry offers Retry on read failure. [AppErrorBoundary](../../apps/dashboard/src/components/shared/AppErrorBoundary.tsx) handles render crashes. [ConfigurationFaultBanner](../../apps/dashboard/src/components/settings/ConfigurationFaultBanner.tsx) points to Settings for backup recovery or confirmed reset. An ordinary General read failure has a retry. Keep failed reads distinct from verified empty results.
- Queue and logs use skeletons during initial reads. [EmptyState](../../apps/dashboard/src/components/shared/EmptyState.tsx) covers no runs, no matching runs, missing selection and empty operation views. Offer Clear filter for filtered results and the appropriate start action for an empty day. Search can show local matches and a history failure together. Preserve that distinction.

### Editor and synthetic pages

These are separate entry points or mountable components. The production app has no editor, gallery or demo route.

| Entry | Responsibility and boundary |
| --- | --- |
| [WorkflowEditorScreen](../../apps/dashboard/src/components/workflow-modifier/WorkflowEditorScreen.tsx) | Host header, Back and dirty handoff. [WorkflowModifierPage](../../apps/dashboard/src/components/workflow-modifier/WorkflowModifierPage.tsx) scopes overrides to presentation data and added operations to the design overlay. `EditorSidebar`, `DataBankSidebar`, `GraphCanvas`, nodes, edges and inspector edit the graph. The [editor APIs](workspaces.md#editor-and-data-bank) can persist changes. Use a stubbed host for checks. |
| [UiGallery](../../apps/dashboard/src/components/dev/UiGallery.tsx) | Standalone specimens for queue, logs, session cards and controls. No HTML entry. |
| [RebuildDemo](../../apps/dashboard/src/components/dev/rebuild-demo/RebuildDemo.tsx) | Synthetic navigation, day, selection and overlays. `DemoShell`, queue, details, settings, explorer, activity, archive, catalog and kit belong here. Keep the archive ledger across version changes. Relaunch retains the source ID and starts a new simulated run. Execution status and outcome stay separate. |
| [DemoRunStart](../../apps/dashboard/src/components/dev/rebuild-demo/DemoRunStart.tsx) | Synthetic Input → optional Steps, Values and Options → Confirm. Require replacement values for omitted steps, lock safety gates and start only from Confirm. See the [launcher tests](../../tests/unit/dashboard/rebuild-demo-runstart-timeline.test.ts). Never call real launch or write paths from the demo. |
| [Kit HTML](../../apps/dashboard/src/components/dev/rebuild-demo/kit.html) | Development URL `/components/dev/rebuild-demo/kit.html`. [kit-entry](../../apps/dashboard/src/components/dev/rebuild-demo/kit-entry.tsx) mounts `DemoUiKit`, also rendered by the demo’s kit view. The [demo barrel](../../apps/dashboard/src/components/dev/rebuild-demo/demo-ui.tsx), its [tokens](../../apps/dashboard/src/components/dev/rebuild-demo/ds/tokens.css), theme switch and six primitive modules are local to the demo. |

## Style and state boundaries

- **Route and queue.** [Navigation](../../apps/dashboard/src/lib/dashboard-navigation.ts) owns URL replacement, workflow fallback warning and title. The URL carries workflow, date and selected item. The operation parent stays in memory. App persists sort and holds overview, review and reupload selections. Grouping and status filter live in QueuePanel. [useEntries](../../apps/dashboard/src/components/hooks/useEntries.ts) subscribes by workflow and day, reconciles snapshots and supplies merged groups and server counts. App sorts primaries and computes bulk targets from merged scope. Check targets independently of the visible filter.
- **Attempts.** [useRunsForMergedEntry](../../apps/dashboard/src/components/hooks/useRunsForMergedEntry.ts) pools attempts by workflow, item, day and siblings. It preserves prior results for a failed member and marks history stale. An ordinary refresh keeps a valid selection. A newly arrived latest attempt can advance it. [RunSelector](../../apps/dashboard/src/components/log-panel/RunSelector.tsx) exposes older, newer and dropdown choices. An absent attempt has no selector retry or delete controls. [Logs](../../apps/dashboard/src/components/hooks/useLogs.ts) and [events](../../apps/dashboard/src/components/hooks/useRunEvents.ts) use the active item, run, workflow and day. `useRunScreenshots` refreshes evidence on screenshot events. LogPanel scopes maximize to the selected entry and run. LogStream owns local search, category, visible tab and scrolling.
- **Drafts.** [EditDataTab](../../apps/dashboard/src/components/log-panel/EditDataTab.tsx) keys initial editable values, draft and touched flags by entry ID, run ID and ordered field keys. A new stream object with the same identity preserves edits and the reset baseline. A changed identity starts fresh. [OCR drafts](../../apps/dashboard/src/components/ocr/prep-draft.ts) flush on detach. Use source page count when available. Rendered groups can differ from document length. [Preview parsing](../../tests/unit/dashboard/pdf-page-preview-types.test.ts) rejects corrupt records. [PdfPagePreview](../../apps/dashboard/src/components/shared/PdfPagePreview.tsx) must prove the current image. Missing or invalid pages cannot borrow proof. `useTaskDependencies` polls the active parent every second. Keep approval blocked on unconfirmed dependencies.
- **Reads and events.** Use [useRead](../../apps/dashboard/src/components/hooks/read-resource.ts) with a stable reader, scoped key and `null` to disable. The first subscription starts work and the last cancels it. Retain results within scope. Keep roster and form cache refreshes with the picker and SharePoint status. Queue changes and [browser alerts](../../apps/dashboard/src/components/hooks/useSessions.ts) compare consecutive live snapshots. Keep the first snapshot silent. Derive views from these owners and mutate through explicit actions. Follow the [source policy](codebase-conventions.md#change-limits) and [browser boundary](workspaces.md#browser-dependencies).
- **Keys.** Bind [window shortcuts](../../apps/dashboard/src/lib/window-shortcuts.ts) to the owning shell, panel, trigger or overlay via a React ref. Keep the drawer’s document listener on the mounted drawer. Body shortcuts must yield to editable fields, open dialogs and menus. The media viewer marks its open dialog to shield the queue.

## Design decisions

Keep the HR Relay console dense and keyboard-friendly. Use quiet surfaces, fine borders and compact controls. Put the subject, state and available action first. Keep warnings and failures legible with text and icons. Use concise facts about this run, its consequences and recovery. Preserve the existing left rail, queue and detail arrangement.

**Reference evidence.** Step 14A inspected HR Relay revision `f543db9` read-only. Under `src/dashboard`, `ds/theme/tokens.css` and `surfaces/settings/hub-settings.css` share the local row metrics. `surfaces/shell/search/search-palette.css` and `surfaces/notifications/notifications-popover.css` match the palette and inbox dimensions. `surfaces/run-detail/logs/log-timeline.tsx` also places cards below stages and constrains them to the panel. The figures below come from local source declarations. See [14B measurements](#step-14b-visual-fixes) for isolated browser results. Reference-only features stay out of scope.

### Choose a primitive

| Need | Reuse |
| --- | --- |
| Layout and overlays | [ui](../../apps/dashboard/src/components/ui/) supplies resizable panels, scroll area, Radix dialog, popover, dropdown, context menu and tooltip wrappers and the HeroUI calendar. Use a popover for queue options or inbox, a menu for commands, a tooltip for supplemental detail and a dialog for a task. History search composes Radix directly for the combobox. |
| Actions and feedback | [IconActionButton](../../apps/dashboard/src/components/shared/IconActionButton.tsx) supplies named 24 or 32 px buttons, focus, tone and disabled pending spinner for row and bulk actions. Reuse the domain action wrappers and [useConfirm](../../apps/dashboard/src/components/shared/useConfirm.tsx) with `ConfirmDialog`. Use native buttons and links with visible focus and Lucide icons. Give every control an accessible name. Keep task errors near the action even when a toast appears. |
| Forms and evidence | Reuse SettingsField within Settings, `RunList` and `Toggle` within LaunchLayout and `RecordField` and `MatchWarnings` within OCR. Use [shared](../../apps/dashboard/src/components/shared/) for cross-feature interactions such as confirmation, media and empty states. Keep workflow rules out of generic controls. |

### Tokens and dimensions

[index.css](../../apps/dashboard/src/index.css) imports Tailwind, HeroUI and React Flow before Relay theme, tokens, shell and workspace. Retain the eleven explicit inline utilities until compiled rules are checked. The graph inherits theme variables. [index.html](../../apps/dashboard/src/index.html) starts dark. In synthetic checks change both the root `dark` class and `data-demo-theme` together. Check portalled content too.

| Owner | Local baseline |
| --- | --- |
| [dashboard-theme.css](../../apps/dashboard/src/relay/dashboard-theme.css) and [tokens.css](../../apps/dashboard/src/relay/tokens.css) | `--ui-*` defines canvas, panel, table, field, stroke, text and semantic colors. `--ds-*` maps surfaces, controls, focus, status, spacing and layers. Tailwind utilities such as `bg-card` and `text-muted-foreground` also read the base variables in index.css. Reuse semantic roles and layer tokens in both themes. Align expanded sidebars with `--ds-sidebar-width`. Keep log category colors with [LogLine](../../apps/dashboard/src/components/log-panel/LogLine.tsx). |
| Type and spacing | [workspace.css](../../apps/dashboard/src/relay/workspace.css) selects system sans (Segoe UI on Windows), Consolas-first mono and 8 px base radius on the themed root. Use mono or tabular figures for log lines, IDs and times. Token size/line-height pairs in px are meta 11/15, body 12/16, UI 13/18, title 14/20, section 16/22 and display 20/26. The spacing steps are 2, 4, 6, 8, 12, 16, 24 and 32 px. |
| [Shell](../../apps/dashboard/src/relay/shell.css) and workspace | Expanded rail clamps 18.5vw to 232–252 px, collapsed rail is 56 px. Workflow rows are 32 px. App saves a 29/71 default split with a 24–50% queue. Inset and divider are 12 px. Panels own overflow. Queue header is 44 px with 28 px buttons and 15 px icons. Cards have 12 px side insets. Footer metadata yields space to actions around 210 and 180 px. |
| [Settings](../../apps/dashboard/src/components/settings/settings.css) | Center the 828 px maximum body. Page title is 28/34, section 16/22, labels 13/18 and hints 12/18. Groups have 16 px radius and inline padding. Row minima are 44 or 60 px, inputs 28 px, switches 40 × 24 px and actions at least 32 px high. General’s dirty footer sticks to the bottom. |
| [Search](../../apps/dashboard/src/relay/search.css) | The palette starts 64 px down and caps at 760 px with 16 px viewport gutters. The list height limit rounds down to whole 36 px rows. Input is 32 px high, results 13 px, metadata 12 px and filter chips 28 px high. Logs reuse `.relay-search-input`. |
| [Logs](../../apps/dashboard/src/relay/log-panel.css) | Header and footer use 28 px buttons with 16 px icons. At 550 px detail width or less tools wrap and footer minima shrink. Timeline columns scroll horizontally with 60 px minima, 4 px gaps and 10 px bars. Tooltip text is 12/18. |
| [Notifications](../../apps/dashboard/src/relay/notifications.css) and [base toast](../../apps/dashboard/src/relay/base-toast.tsx) | Inbox is 400 px wide with a scrollable list, 26 px actions and 13 px titles. Toast viewport is top center, 320 px capped by viewport gutters. Cards use 13/18 titles and 12/16 descriptions. Use existing toast layers and reduced-motion overrides in index.css. |
| Launch and review | LaunchLayout caps width at the smaller of 55rem and 96vw and height at the smaller of 40rem and 94dvh. The new-run picker uses 12rem, dropping to 8rem below `sm`. OCR uses a 420 px source and a 360 px form minimum with a 16 px gap when the padded page has at least 796 px of content width. Smaller pages stack in source order. |

## Compare related views

Follow the same synthetic attempt through the queue, group, details and session drawer. Compare labels, status, layout, keyboard behavior and the targets of enabled actions. Use the [workflow vocabulary](workflow-vocabulary.md#the-row-archetypes). Row shape selects the renderer, `parentRunId` identifies delegation and `queueRowKind` distinguishes person, file and catalog labels. Grouping alone gives no authority to act on children.

| Compare | Expected behavior |
| --- | --- |
| Single rows, members, approvals, previews and operations | Compare EntryItem, DelegationRow and OperationRow, including GroupRowBase and the operation variants. Use QueueRowCard → RowFooter for borders, selection and footer layout. Keep time, attempt, optional secondary ID and duration in order. Let the footer hide optional text at narrow widths. |
| Names and subtitles | Honor projected title and subtitle. Follow [entry display](../../apps/dashboard/src/components/shared/entry-display.ts) and [presentation](../../packages/domain/src/queue-row-presentation.ts) for naming overrides and fallbacks. Person rows can show an EID or trace label. Check trace preference on grouped rows and file or catalog labels on coordinators. |
| Actions | Use [projected actions](../../packages/domain/src/workflow-runtime/projection.ts). Pending rows can bump or cancel, running rows can cancel and terminal rows can retry or delete, subject to policy. Keep the shared button order. Group and approval actions have their own targets. Verify [row, OCR and descendant cancellation](../../apps/dashboard/src/lib/row-cancel-request.ts) separately. |
| Badges and counts | Compare EntryItem and operation header tints using [status styles](../../apps/dashboard/src/components/shared/status-styles.ts) and [derived outcomes](../../packages/domain/src/queue-row-status.ts). Keep Cancelled separate from Failed. Check [filter and count rules](../../apps/dashboard/src/components/queue-panel/queue-status.ts) for authentication and OCR review. [Rail badges](../../apps/dashboard/src/lib/workflow-rail-counts.ts) use server counts even when the visible queue is filtered. |
| Details and sessions | Keep LogPanel's tabs and pipeline tied to the selected attempt. Workflow detail fields, operation screenshots and review slots can differ. WorkflowBox strips the trailing instance number for display, shows the trace during work when available and uses step or phase text. Its stop action targets that instance. |

Report each discrepancy with the affected state, source and expected behavior. Prioritize wrong identity, scope or status over cosmetic differences. Fix shared behavior at its owner and keep intentional workflow differences local.

## Step 14B visual fixes

Run `node windows/check-dashboard-surfaces.mjs` from the repository root. The [focused Chromium fixture](../../windows/check-dashboard-surfaces.mjs) builds in memory, substitutes synthetic streams and local responses, blocks external requests and prints a new temporary screenshot directory. It exercises light and dark at 1366 × 768 and reduced motion at 1024 × 720. Screenshot names include theme, width and state. Extra compact cases resize only the surface under review.

| Owner | Reproduced on the starting revision | Verified behavior and retained choices |
| --- | --- | --- |
| Queue and overview | Disconnect before the first snapshot produced an empty queue, “all clear” and 100%. A live empty day also showed 100%. | [Queue notices](../../apps/dashboard/src/components/queue-panel/QueueEmptyCta.tsx) separate pending, unavailable and retained data. The first live snapshot replaces stale results. Overview keeps dated counts on disconnect and withholds health bars and rates. A date change starts clean. A confirmed zero has no percentage. A missing map or workflow total means unavailable. A supplied [sparse failure map](../../packages/tracker/src/dashboard/entries-payload.ts) omits zeros. The existing non-failed measure uses queue and failure counts, including active work. It cannot establish completed successes. Suppress the rate if any failure count exceeds its total. |
| OCR review | In a 376 px detail panel the padded pile scrolled to 836 px. Person and blank pages also required the full two-column grid. | Long failed-page errors now wrap above the retry control. The shared [page container](../../apps/dashboard/src/relay/workspace.css) measures space after padding. At 920 px the multi-record source stays sticky beside the form. The person form stays sticky beside its pages. At 376 px the stack scrolls together to avoid covering fields. Record identity, warnings, blank and retry controls remain reachable. Switching from a proven page to a failed preview disables approval. Proof, dependency and draft owners are unchanged. |
| Settings | At 1366 px the portalled sidebar ended at 232 px and the rail at 252 px. Pending and denied account reads claimed local storage. | The shared root token gives both expanded edges 252 px at 1366 and 232 px at 1024. Settings stays expanded over a collapsed rail. The 680 px layout keeps its own scrolling nav. Long paths, dirty footer, discard, field search, Account loading, unavailability, reopening and reveal were exercised. Missing account sources fail the read. Duo status remains independent. |
| Search and timeline | Thin search borders and faint metadata were hard to see. After filtering, Escape read the initial empty query and closed the palette. A 22-child authentication card reached 671 px in a 376 px panel. | Search and log search share a two-pixel ring. Escape reads the current input before closing. Stage cards open below focused or hovered groups. Radix supplies the space to the panel edge with flipping disabled. Cards cap at 360 px, wrap long labels and scroll vertically. More than eight children use dense rows. Check first and last stages and partial durations. |
| Queue and log controls | Every tab took a Tab stop, Right Arrow left focus on Logs and row key handlers caught nested controls. Category dots disagreed with lines. | [SurfaceTabs](../../apps/dashboard/src/components/log-panel/SurfaceTabs.tsx) has one stop, Left/Right wrap and Home/End select visible tabs. The persistent tabpanel references the selection. Focused queue arrows follow rows, nested controls keep Enter and Space and grouped metadata keeps its pointer target without a second stop. Log history tracks disconnection per stream. Fill, Navigate and Extract use cyan, slate and warning. Success and waiting follow the theme. |
| Inbox and toasts | The inbox already capped its 400 px width at viewport gutters. Long text competed for action space. Base UI exposed the toast title but no separate dismissal control. | Retain the cap, reserve room for three row actions and wrap the header. Verify keyboard focus at a 380 px viewport. Toasts stay top center. The accessibility tree exposes the title, description, action and named dismissal. Card Enter, Space and Escape dismiss. The action still runs once. Inbox state and toast lifetimes remain separate. |
| Launch and fallbacks | Reupload used 38 px horizontal padding against 20 px in launch. Startup, crashes and initial skeletons lacked explicit feedback. | Keep reupload separate with the same 20 px inset, scrolling body, wrapping footer and 38 px worker controls. Launch keeps its 32 px primary action. Preparing, uploading and waiting for a response have distinct copy. Startup and skeletons announce pending reads. Failures expose recovery actions. Test registry retry, a synthetic render error and keyboard return from the launcher. |

The [14B checkpoint](repository-plan.md#step-14b-dashboard-fixes) covers component fixtures. The production entry, real stream transport, complete keyboard paths, zoom and end-to-end integration remain with 14C. Accessibility checks used Chromium roles, focus and the accessibility tree. Spoken output needs assistive technology verification.

## Step 14C verification

Use fresh, isolated storage and invented fixtures only. Stub privileged actions and account, upload and review responses. Never contact HR sites, use operator profiles or capture real data. Record viewport, theme, motion, fixture, focused control and outcome for each failure. The [Tailwind guards](../../tests/unit/architecture/frontend-tailwind-compliance.test.ts) check source patterns for animation, stacking utilities, image attributes and colors. Browser checks still need to establish layout, contrast, interaction and announcements.

| Exercise | Pass conditions |
| --- | --- |
| Themes and responsive layout | Inspect light and dark at 1366 × 768 and 1024 × 720. Include reduced motion, zoom, collapsed rail, both split limits, long labels, empty and dense lists. Cross the 550 px log and 545 px Settings container rules and 680 px Settings viewport rule in focused fixtures. Check clipping, independent scroll, focus rings, disabled states and contrast in portals. |
| Shell and keyboard | From body focus try `/`, `?`, `[`, `]`, `g` then `t` and Ctrl+J. Tab and Shift+Tab through rail start, setup, day picker, calendar, sessions, menus and confirmations. Escape closes the active layer and returns focus. Typing and modal keys must leave the queue untouched. |
| Search, Settings and feedback | Check combobox active descendant, arrows, Enter, filter reset and Escape to clear then close. Exercise late and failed responses. Follow Settings search to a field, switch sections, save or discard General, test a fault and retry, and inspect Account pending, reveal, error and Duo status. Check inbox filters, unread counts and dismissal. Verify toast stacking, action, timeout and dismissal with Enter, Space or Escape. |
| Queue and details | Follow [one attempt](#compare-related-views) through grouping, filters, bulk scope, batch back, 80 and 81+ rows, arrows and selection refresh. Intercept Ctrl+Shift+R and `x` to check rerun and cancel targets without side effects. Check tab and panel relationships, arrow navigation, stage focus, grouped authentication, category search, lost connection, manual scroll, auto-scroll, maximize, stale attempts and gallery keys. |
| Launch, review and isolated hosts | Exercise typed, rerun, upload, reupload, setup handoff, gated and rejected states without dispatch. Check initial focus, modal containment and return to the opener. Check single, multi, blank, failed and switched OCR pages, hide and return, draft and proof isolation. Check editor focus, fit, cancellation and dirty handoff separately from demo menus, archive, launcher gates and reduced motion. |

Run the [full checkpoint](../../AGENTS.md#verification) once at the end of 14C. Use the current build for [integrated Chromium](../../windows/check-dashboard.mjs) with `node --import tsx windows/check-dashboard.mjs --integrated` and run `node windows/check-dashboard-lifecycles.mjs` for the [isolated hosts](../../windows/check-dashboard-lifecycles.mjs). Supplement the scripts with the cases above. Prior [lifecycle results](repository-plan.md#step-11d-dashboard-lifecycles) describe an earlier build.

### Step 14C findings and repeat checks

Start the probes above with empty storage. Use the surface harness for controlled failures, the lifecycle harness for independent hosts and the integrated build for loopback HTTP, SSE and persistence. The following measurements use CSS pixels. The supplemental keyboard and contrast review used the same in-memory fixtures and Chromium with intercepted requests. Retain the existing operator, approval and retry gates.

| Fixture and original failure | Fix and observed result |
| --- | --- |
| Light 1024 × 720, reduced motion, log category menu. Pressing `]` changed workflow. Settings, a nested delete confirmation and the demo launcher lost focus on Escape. The media viewer left focus outside its dialog. | [Shell shortcuts](../../apps/dashboard/src/lib/window-shortcuts.ts) yield to menus, dialogs, editing, composition and handled events. [Dialog focus](../../apps/dashboard/src/components/ui/dialog.tsx) restores a connected opener when focus would otherwise fall to the body. Keep the launcher's explicit handoff. The gallery uses Radix containment. Tab and Shift+Tab wrapped between Close and Next. The sessions trigger and drawer support Escape. Dismissing the last inbox row leaves focus in Notifications. |
| Same fixture, focused final queue row. Changing from 80 to 81 rows lost focus. At the default split a batch sort control overlapped Retry and clipped Review. | [QueueRowCard](../../apps/dashboard/src/components/queue-panel/QueueRowCard.tsx) restores a remounted row by ID inside the same list. Checked both directions and arrow selection across virtual windows. Batch actions wrap below sort. Enter focuses Back and Back returns to the group when mounted. Filtering to one failure kept four bulk entries and two stoppable targets. The two-member batch had its own preview and scope. |
| Expanded rail, light 683 × 384, reduced motion, separator at Home. Queue content fell to 97 px, time collided with actions and the options footer fell below the viewport. | Keep the 24–50% split and a 792 px minimum for the pair. Smaller workspaces scroll horizontally inside main. Options scroll independently to the focused bulk control (328 px visible of 406). At 1024 the queue interior measured 179–375 px and detail 573–377 px. At 1366 the corresponding widths were 256–536 and 818–538. Log tools wrapped at 550 and stayed inline at 551. Settings fields stacked at 545 and split at 546 (867 and 868 viewports). Navigation stacked at 680 and remained beside the body at 681. |
| Both themes, 1024 × 720 reduced motion, 376 px OCR review and reupload. Muted page numbers, recovery links, warnings and PDF hints used additional transparency. Zero-count filters looked disabled while remaining interactive. | Removed extra dimming. Approximate computed text contrast against solid backgrounds for light and dark respectively rose from 2.40 and 3.01 to 5.17 and 6.23 for failed-page metadata, 3.58 and 4.27 to 7.08 and 6.62 for match warnings, and 2.94 and 3.62 to 5.45 and 5.95 for PDF labels. Sampled queue filters reached 5.57 and 5.80 or higher. Disabled controls remain muted and unavailable, including Select all (about 1.77 and 2.01). Check disabled semantics and keep explanations readable outside them. Page loading and failure now expose status text. |
| Same light 1024 × 720 fixture, running OCR session with Ready browser and Stop button. The hard-coded colors measured about 1.43 and 2.31 against their surfaces. | [WorkflowBox](../../apps/dashboard/src/components/terminal-drawer/WorkflowBox.tsx) uses theme colors. Ready and Stop reached 4.63 and 6.14. The session and detail showed the same trace and Verify step. Escape from the drawer returned to Sessions console. No daemon stop was sent. |
| Light 1024 × 720, reduced motion, 376 px pile with two records on page 1, blank page 2 and failed page 3. Mark as blank produced “Page 3 of 2” without a source total. Selecting a PDF with an empty form catalog enabled an inert Run button. | [Page labels](../../apps/dashboard/src/components/ocr/page-position.ts) show the source page alone when the total is absent or inconsistent. The failed card kept page 3 and a confirmed single page showed 1 of 1. Page proof and the approval gate still receive the original source total. An unavailable dependency check blocked approval until a successful refresh. Reupload now disables Run and identifies missing form metadata. With synthetic metadata, the intercepted request carried the file, session and previous run. The pending controls locked and the rejected response appeared as an alert. |

**Additional exercises.** Tab traversed collapse, notifications, search, Dashboard, workflows and starts, setup, Settings, sessions and queue controls. Calendar arrows moved days and successive Escapes returned to Calendar and Queue options. Tested body shortcuts, typing in log search, modal containment, General HTTP failure and retry, setup focus, account states, stale history after selecting Older, the inbox category and target, and four timed notices. Three notices were visible and the fourth was inert. The stack expired. Intercepted Ctrl+Shift+R source reads and `x` cancellations identified the selected attempts, including pending and running targets. Rejected OCR approval and retry requests identified the selected session and page 3 respectively. No job ran.

At 376 px the first and last hovered timeline cards started at y=117 below triggers ending at 111. The grouped card measured 352 × 433. The overview displayed 67% for two failures in six, >99% for one in 200 and no aggregate rate for contradictory counts. Missing workflow totals showed unavailable. The demo archive showed 820 synthetic runs. Blank launch input blocked Next. A synthetic EID reached Options and Confirm, then Escape returned to Start a run. The demo menu returned to its trigger.

**Evidence limits.** Checked screenshots, bounding boxes, computed styles, real keyboard events, Playwright role snapshots and the Chromium accessibility tree including names, selected options, dialog and tab relationships and live properties. This is sampled coverage. No spoken screen-reader output, native file picker, actual browser permission grant, Windows display scaling or installed WebView2 behavior was tested. Zoom used 683 × 384 at device scale 2 and a separate 1.5 page-scale emulation. It did not change system settings or use the browser zoom menu. See the [checkpoint](repository-plan.md#step-14c-checkpoint) for results and limitations.

## Component index

List each TSX path once below its owner, including unmounted components. The [source-policy check](../../tests/unit/architecture/source-policy.test.ts) compares these links with [Git-visible files](../../tests/unit/architecture/helpers/guard-files.ts) under `apps/dashboard` (tracked and non-ignored untracked). It checks inventory only. Trace imports from `main.tsx` and each [separate host](#editor-and-synthetic-pages) when ownership changes.

### Application and providers

- [App](../../apps/dashboard/src/App.tsx)
- [lib/workflows-context](../../apps/dashboard/src/lib/workflows-context.tsx)
- [Browser entry](../../apps/dashboard/src/main.tsx)
- [relay/Toaster](../../apps/dashboard/src/relay/Toaster.tsx)
- [relay/base-toast](../../apps/dashboard/src/relay/base-toast.tsx)

### dev

- [UiGallery](../../apps/dashboard/src/components/dev/UiGallery.tsx)
- [rebuild-demo/DemoActions](../../apps/dashboard/src/components/dev/rebuild-demo/DemoActions.tsx)
- [rebuild-demo/DemoActivityReport](../../apps/dashboard/src/components/dev/rebuild-demo/DemoActivityReport.tsx)
- [rebuild-demo/DemoArchive](../../apps/dashboard/src/components/dev/rebuild-demo/DemoArchive.tsx)
- [rebuild-demo/DemoBulkBar](../../apps/dashboard/src/components/dev/rebuild-demo/DemoBulkBar.tsx)
- [rebuild-demo/DemoCatalogView](../../apps/dashboard/src/components/dev/rebuild-demo/DemoCatalogView.tsx)
- [rebuild-demo/DemoContextRail](../../apps/dashboard/src/components/dev/rebuild-demo/DemoContextRail.tsx)
- [rebuild-demo/DemoEvidence](../../apps/dashboard/src/components/dev/rebuild-demo/DemoEvidence.tsx)
- [rebuild-demo/DemoExplorer](../../apps/dashboard/src/components/dev/rebuild-demo/DemoExplorer.tsx)
- [rebuild-demo/DemoFailure](../../apps/dashboard/src/components/dev/rebuild-demo/DemoFailure.tsx)
- [rebuild-demo/DemoIntake](../../apps/dashboard/src/components/dev/rebuild-demo/DemoIntake.tsx)
- [rebuild-demo/DemoLogPanel](../../apps/dashboard/src/components/dev/rebuild-demo/DemoLogPanel.tsx)
- [rebuild-demo/DemoParkResolve](../../apps/dashboard/src/components/dev/rebuild-demo/DemoParkResolve.tsx)
- [rebuild-demo/DemoQueue](../../apps/dashboard/src/components/dev/rebuild-demo/DemoQueue.tsx)
- [rebuild-demo/DemoReceipt](../../apps/dashboard/src/components/dev/rebuild-demo/DemoReceipt.tsx)
- [rebuild-demo/DemoRunIdentity](../../apps/dashboard/src/components/dev/rebuild-demo/DemoRunIdentity.tsx)
- [rebuild-demo/DemoRunStart](../../apps/dashboard/src/components/dev/rebuild-demo/DemoRunStart.tsx)
- [rebuild-demo/DemoRunStartKit](../../apps/dashboard/src/components/dev/rebuild-demo/DemoRunStartKit.tsx)
- [rebuild-demo/DemoSettings](../../apps/dashboard/src/components/dev/rebuild-demo/DemoSettings.tsx)
- [rebuild-demo/DemoShell](../../apps/dashboard/src/components/dev/rebuild-demo/DemoShell.tsx)
- [rebuild-demo/DemoTopBarSurfaces](../../apps/dashboard/src/components/dev/rebuild-demo/DemoTopBarSurfaces.tsx)
- [rebuild-demo/DemoUiKit](../../apps/dashboard/src/components/dev/rebuild-demo/DemoUiKit.tsx)
- [rebuild-demo/DemoVersionBump](../../apps/dashboard/src/components/dev/rebuild-demo/DemoVersionBump.tsx)
- [rebuild-demo/RebuildDemo](../../apps/dashboard/src/components/dev/rebuild-demo/RebuildDemo.tsx)
- [rebuild-demo/demo-shortcuts](../../apps/dashboard/src/components/dev/rebuild-demo/demo-shortcuts.tsx)
- [rebuild-demo/demo-status](../../apps/dashboard/src/components/dev/rebuild-demo/demo-status.tsx)
- [rebuild-demo/demo-ui](../../apps/dashboard/src/components/dev/rebuild-demo/demo-ui.tsx)
- [rebuild-demo/ds/primitives-core](../../apps/dashboard/src/components/dev/rebuild-demo/ds/primitives-core.tsx)
- [rebuild-demo/ds/primitives-data](../../apps/dashboard/src/components/dev/rebuild-demo/ds/primitives-data.tsx)
- [rebuild-demo/ds/primitives-form](../../apps/dashboard/src/components/dev/rebuild-demo/ds/primitives-form.tsx)
- [rebuild-demo/ds/primitives-layout](../../apps/dashboard/src/components/dev/rebuild-demo/ds/primitives-layout.tsx)
- [rebuild-demo/ds/primitives-overlay](../../apps/dashboard/src/components/dev/rebuild-demo/ds/primitives-overlay.tsx)
- [rebuild-demo/ds/primitives-status](../../apps/dashboard/src/components/dev/rebuild-demo/ds/primitives-status.tsx)
- [rebuild-demo/kit-entry](../../apps/dashboard/src/components/dev/rebuild-demo/kit-entry.tsx)

### hooks

- [useOperationQueueContext](../../apps/dashboard/src/components/hooks/useOperationQueueContext.tsx)
- [useTerminalDrawer](../../apps/dashboard/src/components/hooks/useTerminalDrawer.tsx)

### log-panel

- [EditDataTab](../../apps/dashboard/src/components/log-panel/EditDataTab.tsx)
- [EidApprovalBanner](../../apps/dashboard/src/components/log-panel/EidApprovalBanner.tsx)
- [ExportMenu](../../apps/dashboard/src/components/log-panel/ExportMenu.tsx)
- [LogLine](../../apps/dashboard/src/components/log-panel/LogLine.tsx)
- [LogPanel](../../apps/dashboard/src/components/log-panel/LogPanel.tsx)
- [LogStream](../../apps/dashboard/src/components/log-panel/LogStream.tsx)
- [OperationScreenshotsPanel](../../apps/dashboard/src/components/log-panel/OperationScreenshotsPanel.tsx)
- [RunSelector](../../apps/dashboard/src/components/log-panel/RunSelector.tsx)
- [ScreenshotCard](../../apps/dashboard/src/components/log-panel/ScreenshotCard.tsx)
- [ScreenshotLightbox](../../apps/dashboard/src/components/log-panel/ScreenshotLightbox.tsx)
- [ScreenshotTile](../../apps/dashboard/src/components/log-panel/ScreenshotTile.tsx)
- [ScreenshotsPanel](../../apps/dashboard/src/components/log-panel/ScreenshotsPanel.tsx)
- [StepPipeline](../../apps/dashboard/src/components/log-panel/StepPipeline.tsx)
- [SurfaceTabs](../../apps/dashboard/src/components/log-panel/SurfaceTabs.tsx)
- [ViewDataPanel](../../apps/dashboard/src/components/log-panel/ViewDataPanel.tsx)

### navigation

- [InputRunPanel](../../apps/dashboard/src/components/navigation/InputRunPanel.tsx)
- [NotificationBell](../../apps/dashboard/src/components/navigation/NotificationBell.tsx)
- [RunSettingsMenu](../../apps/dashboard/src/components/navigation/RunSettingsMenu.tsx)
- [SearchBar](../../apps/dashboard/src/components/navigation/SearchBar.tsx)
- [SearchResults](../../apps/dashboard/src/components/navigation/SearchResults.tsx)
- [ShortcutsGuide](../../apps/dashboard/src/components/navigation/ShortcutsGuide.tsx)
- [TopBar](../../apps/dashboard/src/components/navigation/TopBar.tsx)
- [TopBarRunButton](../../apps/dashboard/src/components/navigation/TopBarRunButton.tsx)
- [WorkflowRail](../../apps/dashboard/src/components/navigation/WorkflowRail.tsx)

### oath-upload

- [DuplicateBanner](../../apps/dashboard/src/components/oath-upload/DuplicateBanner.tsx)

### ocr

- [DelegationRow](../../apps/dashboard/src/components/ocr/DelegationRow.tsx)
- [EcRecordView](../../apps/dashboard/src/components/ocr/EcRecordView.tsx)
- [EmptyPagePlaceholder](../../apps/dashboard/src/components/ocr/EmptyPagePlaceholder.tsx)
- [FailedPageCard](../../apps/dashboard/src/components/ocr/FailedPageCard.tsx)
- [OathRecordView](../../apps/dashboard/src/components/ocr/OathRecordView.tsx)
- [OcrReviewPane](../../apps/dashboard/src/components/ocr/OcrReviewPane.tsx)
- [PrepReviewFormCard](../../apps/dashboard/src/components/ocr/PrepReviewFormCard.tsx)
- [PrepReviewMultiPair](../../apps/dashboard/src/components/ocr/PrepReviewMultiPair.tsx)
- [PrepReviewPageLayout](../../apps/dashboard/src/components/ocr/PrepReviewPageLayout.tsx)
- [PrepReviewPair](../../apps/dashboard/src/components/ocr/PrepReviewPair.tsx)
- [PrepReviewPersonSection](../../apps/dashboard/src/components/ocr/PrepReviewPersonSection.tsx)
- [RecordScreenshotStrip](../../apps/dashboard/src/components/ocr/RecordScreenshotStrip.tsx)
- [VerifyRecordView](../../apps/dashboard/src/components/ocr/VerifyRecordView.tsx)
- [shared/MatchWarnings](../../apps/dashboard/src/components/ocr/shared/MatchWarnings.tsx)
- [shared/RecordField](../../apps/dashboard/src/components/ocr/shared/RecordField.tsx)

### overview

- [OverviewPanel](../../apps/dashboard/src/components/overview/OverviewPanel.tsx)

### queue-panel

- [ApprovalDelegationFooterActions](../../apps/dashboard/src/components/queue-panel/ApprovalDelegationFooterActions.tsx)
- [DeleteAllButton](../../apps/dashboard/src/components/queue-panel/DeleteAllButton.tsx)
- [EntryItem](../../apps/dashboard/src/components/queue-panel/EntryItem.tsx)
- [OperationCancelButton](../../apps/dashboard/src/components/queue-panel/OperationCancelButton.tsx)
- [OperationFooterActions](../../apps/dashboard/src/components/queue-panel/OperationFooterActions.tsx)
- [OperationRow](../../apps/dashboard/src/components/queue-panel/OperationRow.tsx)
- [QueueEmptyCta](../../apps/dashboard/src/components/queue-panel/QueueEmptyCta.tsx)
- [QueuePanel](../../apps/dashboard/src/components/queue-panel/QueuePanel.tsx)
- [QueueRowCard](../../apps/dashboard/src/components/queue-panel/QueueRowCard.tsx)
- [QueueRows](../../apps/dashboard/src/components/queue-panel/QueueRows.tsx)
- [QueueSortDropdown](../../apps/dashboard/src/components/queue-panel/QueueSortDropdown.tsx)
- [RetryAllButton](../../apps/dashboard/src/components/queue-panel/RetryAllButton.tsx)
- [RowFooter](../../apps/dashboard/src/components/queue-panel/RowFooter.tsx)
- [StatPills](../../apps/dashboard/src/components/queue-panel/StatPills.tsx)
- [StatusCounts](../../apps/dashboard/src/components/queue-panel/StatusCounts.tsx)
- [StopAllButton](../../apps/dashboard/src/components/queue-panel/StopAllButton.tsx)
- [group-row-base](../../apps/dashboard/src/components/queue-panel/group-row-base.tsx)
- [operation-queue-view](../../apps/dashboard/src/components/queue-panel/operation-queue-view.tsx)
- [operation-row-variants](../../apps/dashboard/src/components/queue-panel/operation-row-variants.tsx)

### run-modal

- [LaunchLayout](../../apps/dashboard/src/components/run-modal/LaunchLayout.tsx)
- [RunLauncher](../../apps/dashboard/src/components/run-modal/RunLauncher.tsx)
- [RunModal](../../apps/dashboard/src/components/run-modal/RunModal.tsx)
- [SharePointDownloadButton](../../apps/dashboard/src/components/run-modal/SharePointDownloadButton.tsx)

### settings

- [AccountSettings](../../apps/dashboard/src/components/settings/AccountSettings.tsx)
- [AiAssistSection](../../apps/dashboard/src/components/settings/AiAssistSection.tsx)
- [ConfigurationFaultBanner](../../apps/dashboard/src/components/settings/ConfigurationFaultBanner.tsx)
- [DuoSetup](../../apps/dashboard/src/components/settings/DuoSetup.tsx)
- [ReferencePanels](../../apps/dashboard/src/components/settings/ReferencePanels.tsx)
- [SettingsDialog](../../apps/dashboard/src/components/settings/SettingsDialog.tsx)
- [SettingsField](../../apps/dashboard/src/components/settings/SettingsField.tsx)
- [SettingsNav](../../apps/dashboard/src/components/settings/SettingsNav.tsx)
- [WorkspaceField](../../apps/dashboard/src/components/settings/WorkspaceField.tsx)

### shared

- [AppErrorBoundary](../../apps/dashboard/src/components/shared/AppErrorBoundary.tsx)
- [BumpButton](../../apps/dashboard/src/components/shared/BumpButton.tsx)
- [ConfirmDialog](../../apps/dashboard/src/components/shared/ConfirmDialog.tsx)
- [DeleteButton](../../apps/dashboard/src/components/shared/DeleteButton.tsx)
- [EmptyState](../../apps/dashboard/src/components/shared/EmptyState.tsx)
- [IconActionButton](../../apps/dashboard/src/components/shared/IconActionButton.tsx)
- [MediaLightbox](../../apps/dashboard/src/components/shared/MediaLightbox.tsx)
- [PdfPagePreview](../../apps/dashboard/src/components/shared/PdfPagePreview.tsx)
- [RetryButton](../../apps/dashboard/src/components/shared/RetryButton.tsx)
- [RowCancelButton](../../apps/dashboard/src/components/shared/RowCancelButton.tsx)
- [ShortcutList](../../apps/dashboard/src/components/shared/ShortcutList.tsx)
- [WorkerStepper](../../apps/dashboard/src/components/shared/WorkerStepper.tsx)
- [useConfirm](../../apps/dashboard/src/components/shared/useConfirm.tsx)

### terminal-drawer

- [AddWorkerButton](../../apps/dashboard/src/components/terminal-drawer/AddWorkerButton.tsx)
- [BrowserChip](../../apps/dashboard/src/components/terminal-drawer/BrowserChip.tsx)
- [LiveIndicator](../../apps/dashboard/src/components/terminal-drawer/LiveIndicator.tsx)
- [TerminalDrawer](../../apps/dashboard/src/components/terminal-drawer/TerminalDrawer.tsx)
- [WorkflowBox](../../apps/dashboard/src/components/terminal-drawer/WorkflowBox.tsx)

### ui

- [calendar](../../apps/dashboard/src/components/ui/calendar.tsx)
- [context-menu](../../apps/dashboard/src/components/ui/context-menu.tsx)
- [dialog](../../apps/dashboard/src/components/ui/dialog.tsx)
- [dropdown-menu](../../apps/dashboard/src/components/ui/dropdown-menu.tsx)
- [popover](../../apps/dashboard/src/components/ui/popover.tsx)
- [resizable](../../apps/dashboard/src/components/ui/resizable.tsx)
- [scroll-area](../../apps/dashboard/src/components/ui/scroll-area.tsx)
- [tooltip](../../apps/dashboard/src/components/ui/tooltip.tsx)

### workflow-modifier

- [DataBankSidebar](../../apps/dashboard/src/components/workflow-modifier/DataBankSidebar.tsx)
- [EditorSidebar](../../apps/dashboard/src/components/workflow-modifier/EditorSidebar.tsx)
- [SchemeHotspot](../../apps/dashboard/src/components/workflow-modifier/SchemeHotspot.tsx)
- [TokenTemplateInput](../../apps/dashboard/src/components/workflow-modifier/TokenTemplateInput.tsx)
- [WorkflowEditorScreen](../../apps/dashboard/src/components/workflow-modifier/WorkflowEditorScreen.tsx)
- [WorkflowModifierPage](../../apps/dashboard/src/components/workflow-modifier/WorkflowModifierPage.tsx)
- [graph/DataBankOpDialog](../../apps/dashboard/src/components/workflow-modifier/graph/DataBankOpDialog.tsx)
- [graph/DataBankPalette](../../apps/dashboard/src/components/workflow-modifier/graph/DataBankPalette.tsx)
- [graph/GraphCanvas](../../apps/dashboard/src/components/workflow-modifier/graph/GraphCanvas.tsx)
- [graph/NodeInspector](../../apps/dashboard/src/components/workflow-modifier/graph/NodeInspector.tsx)
- [graph/edges/edge-registry](../../apps/dashboard/src/components/workflow-modifier/graph/edges/edge-registry.tsx)
- [graph/nodes/ActionNode](../../apps/dashboard/src/components/workflow-modifier/graph/nodes/ActionNode.tsx)
- [graph/nodes/DelegationNodes](../../apps/dashboard/src/components/workflow-modifier/graph/nodes/DelegationNodes.tsx)
- [graph/nodes/IntentNodes](../../apps/dashboard/src/components/workflow-modifier/graph/nodes/IntentNodes.tsx)
- [graph/nodes/LaneShell](../../apps/dashboard/src/components/workflow-modifier/graph/nodes/LaneShell.tsx)
- [graph/nodes/NodeFrame](../../apps/dashboard/src/components/workflow-modifier/graph/nodes/NodeFrame.tsx)
- [graph/nodes/OpsLaneNode](../../apps/dashboard/src/components/workflow-modifier/graph/nodes/OpsLaneNode.tsx)
- [graph/nodes/RowNode](../../apps/dashboard/src/components/workflow-modifier/graph/nodes/RowNode.tsx)
- [graph/nodes/StepNode](../../apps/dashboard/src/components/workflow-modifier/graph/nodes/StepNode.tsx)

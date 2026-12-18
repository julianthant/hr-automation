# Dashboard component and design map

Use this page before changing the dashboard. Find the surface below, follow its source link and use the closest existing component. Edit this map when ownership or a design decision changes.

[main.tsx](../../apps/dashboard/src/main.tsx) installs local request authentication and mounts [App.tsx](../../apps/dashboard/src/App.tsx). The app owns workflow, date and run selection. A route change should update the selected content while preserving the surrounding workspace.

## Choose a surface

| Change | Start here | Reuse and behavior |
| --- | --- | --- |
| Shell and workflow rail | [TopBar](../../apps/dashboard/src/components/navigation/TopBar.tsx) and [WorkflowRail](../../apps/dashboard/src/components/navigation/WorkflowRail.tsx) | `WorkspaceRail` owns the collapsed state and tools. Keep the workflow list on the left. The timeline opens downwards. Keep the sample user, keyboard icon and explorer out of the rail. |
| Search and inbox | [SearchBar](../../apps/dashboard/src/components/navigation/SearchBar.tsx) and [NotificationBell](../../apps/dashboard/src/components/navigation/NotificationBell.tsx) | Use SearchResults for grouped matches and the shared notification feed for read and dismissed state. Preserve keyboard navigation, Escape and focus return. |
| Overview | [OverviewPanel](../../apps/dashboard/src/components/overview/OverviewPanel.tsx) | Display actual queue counts. Keep an unknown count distinct from zero. |
| Queue | [QueuePanel](../../apps/dashboard/src/components/queue-panel/QueuePanel.tsx) and [QueueRows](../../apps/dashboard/src/components/queue-panel/QueueRows.tsx) | Keep sorting, group membership and status filtering in their existing owners. Reuse QueueRowCard, EntryItem and OperationRow. Preserve scrolling and row selection with long queues. |
| Run and rerun | [RunLauncher](../../apps/dashboard/src/components/run-modal/RunLauncher.tsx) | Use run-launch-context for a shared entry point. LaunchLayout owns the frame. RetryButton retains the selected attempt. |
| Run details | [LogPanel](../../apps/dashboard/src/components/log-panel/LogPanel.tsx) | RunSelector determines the attempt. StepPipeline and LogStream share the panel. Use existing header spacing, icon actions, status placement and tab order. |
| Document evidence | [ScreenshotsPanel](../../apps/dashboard/src/components/log-panel/ScreenshotsPanel.tsx) and [MediaLightbox](../../apps/dashboard/src/components/shared/MediaLightbox.tsx) | Keep evidence tied to the selected run. Reuse the lightbox controls and label every page. |
| OCR and uploads | [OcrReviewPane](../../apps/dashboard/src/components/ocr/OcrReviewPane.tsx) and [RunModal](../../apps/dashboard/src/components/run-modal/RunModal.tsx) | Preserve source-page proof, validation and explicit review. Use workflow-specific banners beside the affected record. |
| Settings | [SettingsDialog](../../apps/dashboard/src/components/settings/SettingsDialog.tsx) | The packaged rail shows one Finish setup action until both the effective timekeeper and workspace are available. [WorkspaceField](../../apps/dashboard/src/components/settings/WorkspaceField.tsx) links affected launches to General and uses the existing draft, save and discard controls. General holds common preferences. Account owns UCPath and Duo. Keyboard lists shortcuts. Keep configuration faults visible. Do not add AI or explorer tabs. |
| Sessions | [TerminalDrawer](../../apps/dashboard/src/components/terminal-drawer/TerminalDrawer.tsx) | Use WorkflowBox and BrowserChip to present worker and browser status. Keep drawer controls distinct from per-run actions. |
| Transient feedback | [notify](../../apps/dashboard/src/lib/notify.ts) and [Toaster](../../apps/dashboard/src/relay/Toaster.tsx) | Use the shared top-center toast viewport. Use the inbox for persistent notices. Preserve alert semantics for errors. |

## Style and state boundaries

Keep the Tailwind import first, followed by HeroUI and React Flow base styles in [index.css](../../apps/dashboard/src/index.css). The graph inherits theme variables from the dashboard. Tailwind previously discovered eleven utility names in prose. The explicit inline source list preserves the generated stylesheet through the cleanup. Review that list against the compiled rules before removing entries.

[Edit data](../../apps/dashboard/src/components/log-panel/EditDataTab.tsx) captures the initial editable values, draft and touched flags under the same entry ID, run ID and ordered field keys. A fresh stream object for that identity must preserve both the draft and the reset target. A different identity starts a new baseline. [Preview parsing](../../tests/unit/dashboard/pdf-page-preview-types.test.ts) rejects corrupt records. Missing or malformed optional page metadata stays unavailable.

Keep an explicit run ID selected through refresh. An absent attempt has no retry or delete controls in the selector. Skip virtual rows whose positions have disappeared. In OCR review, use the source PDF page count when available. The number of rendered groups can differ from the document length. A missing or invalid page cannot borrow proof from a different page. See [Step 11F](repository-plan.md#step-11f-dashboard-indexed-access).

The synthetic archive keeps the audit ledger visible across version changes. Relaunch starts a new run from the archived input after confirmation. Keep the source run ID with its result. Member status describes execution, while the outcome describes what the run found.

## Design decisions

1. Start with the layout in [App](../../apps/dashboard/src/App.tsx). Keep the rail, queue and detail area in that order. Each scrollable panel owns its overflow. Check a long workflow name, a long operator label and an empty queue.
2. Choose a primitive from [ui](../../apps/dashboard/src/components/ui/) for generic controls. Use [shared](../../apps/dashboard/src/components/shared/) for domain actions, empty states, confirmations and media. Keep workflow-specific behavior in its feature. Promote it when another area needs the same interaction.
3. Resolve styles through [index.css](../../apps/dashboard/src/index.css), [dashboard-theme.css](../../apps/dashboard/src/relay/dashboard-theme.css) and [tokens.css](../../apps/dashboard/src/relay/tokens.css). Use existing semantic colors, spacing, radii, focus rings and layer tokens. Reuse `--ds-sidebar-width` for aligned sidebars. Avoid per-screen palettes and arbitrary overlay ordering.
4. [shell.css](../../apps/dashboard/src/relay/shell.css) and [workspace.css](../../apps/dashboard/src/relay/workspace.css) own the frame. Local owners include [search](../../apps/dashboard/src/relay/search.css), [notifications](../../apps/dashboard/src/relay/notifications.css), [logs](../../apps/dashboard/src/relay/log-panel.css) and [settings](../../apps/dashboard/src/components/settings/settings.css).
5. Use [hooks](../../apps/dashboard/src/components/hooks/) and [lib](../../apps/dashboard/src/lib/) for existing resources, notifications and dispatch. Derive view state from the selected run. Keep mutations in user actions. Follow the [source policy](codebase-conventions.md#change-limits).
   For [request ownership](repository-plan.md#step-11c-dashboard-requests-and-files), use the [read resource](../../apps/dashboard/src/components/hooks/read-resource.ts) with a stable reader and the selected key. Pass `null` when disabled. Retain results only within the same scope. Keep roster and form cache refreshes with the picker and SharePoint status.
   [Navigation](../../apps/dashboard/src/lib/dashboard-navigation.ts) owns the URL, fallback warning and title. [Queue notifications](../../apps/dashboard/src/lib/queue-notifications.ts) and [browser alerts](../../apps/dashboard/src/components/hooks/useSessions.ts) compare consecutive live snapshots. Keep the first snapshot silent. [OCR drafts](../../apps/dashboard/src/components/ocr/prep-draft.ts) flush with the mounted review. [PDF previews](../../apps/dashboard/src/components/shared/PdfPagePreview.tsx) must prove the current image before approval.
6. Global shortcuts must work when focus is on the document body. Bind [window shortcuts](../../apps/dashboard/src/lib/window-shortcuts.ts) to the owning shell, panel, trigger or overlay through a React ref. Keep the drawer’s document listener on the mounted drawer. Let editable fields and dialogs handle their own keys. The media viewer marks its open dialog so arrows and row actions cannot reach the queue behind it.
7. Use native buttons and links, visible focus and Lucide icons. Give every control an accessible name, including icon buttons. Check contrast, truncation and reduced motion in both themes. Test Escape, long and empty lists, error states and a 1024 × 720 workspace. See the [Tailwind checks](../../tests/unit/architecture/frontend-tailwind-compliance.test.ts).
8. At the [verification checkpoint](../../AGENTS.md#verification), use a current dashboard build (`npm.cmd run build:dashboard` for the UI alone) and `node --import tsx windows/check-dashboard.mjs --integrated` with synthetic fixtures. Run the [lifecycle check](../../windows/check-dashboard-lifecycles.mjs) for review, media, scrolling, editor host and demo changes. See [Step 11D](repository-plan.md#step-11d-dashboard-lifecycles) for ownership and coverage. Never capture real HR data for docs.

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

## Component index

The index lists TSX files by ownership. Open [components](../../apps/dashboard/src/components/) for colocated TypeScript helpers. The editor and demo groups are source inventory only. Their presence does not enable a production feature.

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

# Dashboard component and design map

Use this page before changing the dashboard. Find the surface below, follow its source link and use the closest existing component. Edit this map when ownership or a design decision changes.

[main.tsx](../../apps/dashboard/src/main.tsx) installs local request authentication and mounts [App.tsx](../../src/dashboard/App.tsx). The app owns workflow, date and run selection. A route change should update the selected content while preserving the surrounding workspace.

## Choose a surface

| Change | Start here | Reuse and behavior |
| --- | --- | --- |
| Shell and workflow rail | [TopBar](../../src/dashboard/components/navigation/TopBar.tsx) and [WorkflowRail](../../src/dashboard/components/navigation/WorkflowRail.tsx) | `WorkspaceRail` owns the collapsed state and tools. Keep the workflow list on the left. The timeline opens downwards. Keep the sample user, keyboard icon, phone connector and explorer out of the rail. |
| Search and inbox | [SearchBar](../../src/dashboard/components/navigation/SearchBar.tsx) and [NotificationBell](../../src/dashboard/components/navigation/NotificationBell.tsx) | Use SearchResults for grouped matches and the shared notification feed for read and dismissed state. Preserve keyboard navigation, Escape and focus return. |
| Overview | [OverviewPanel](../../src/dashboard/components/overview/OverviewPanel.tsx) | Display actual queue counts. Keep an unknown count distinct from zero. |
| Queue | [QueuePanel](../../src/dashboard/components/queue-panel/QueuePanel.tsx) and [QueueRows](../../src/dashboard/components/queue-panel/QueueRows.tsx) | Keep sorting, group membership and status filtering in their existing owners. Reuse QueueRowCard, EntryItem and OperationRow. Preserve scrolling and row selection with long queues. |
| Run and rerun | [RunLauncher](../../src/dashboard/components/run-modal/RunLauncher.tsx) | Use run-launch-context for a shared entry point. LaunchLayout owns the frame. RetryButton retains the selected attempt. |
| Run details | [LogPanel](../../src/dashboard/components/log-panel/LogPanel.tsx) | RunSelector determines the attempt. StepPipeline and LogStream share the panel. Use existing header spacing, icon actions, status placement and tab order. |
| Document evidence | [ScreenshotsPanel](../../src/dashboard/components/log-panel/ScreenshotsPanel.tsx) and [MediaLightbox](../../src/dashboard/components/shared/MediaLightbox.tsx) | Keep evidence tied to the selected run. Reuse the lightbox controls and label every page. |
| OCR and capture | [OcrReviewPane](../../src/dashboard/components/ocr/OcrReviewPane.tsx) and [capture](../../src/dashboard/components/capture/) | Preserve source-page proof, validation and explicit review. Use workflow-specific banners beside the affected record. |
| Settings | [SettingsDialog](../../src/dashboard/components/settings/SettingsDialog.tsx) | The packaged rail shows one Finish setup action until both the effective timekeeper and workspace are available. [WorkspaceField](../../src/dashboard/components/settings/WorkspaceField.tsx) links affected launches to General and uses the existing draft, save and discard controls. General holds common preferences. Account owns UCPath and Duo. Keyboard lists shortcuts. Keep configuration faults visible. Do not add AI or explorer tabs. |
| Sessions | [TerminalDrawer](../../src/dashboard/components/terminal-drawer/TerminalDrawer.tsx) | Use WorkflowBox and BrowserChip to present worker and browser status. Keep drawer controls distinct from per-run actions. |
| Transient feedback | [notify](../../src/dashboard/lib/notify.ts) and [Toaster](../../src/dashboard/relay/Toaster.tsx) | Use the shared top-center toast viewport. Use the inbox for persistent notices. Preserve alert semantics for errors. |

## Design decisions

1. Start with the layout in [App](../../src/dashboard/App.tsx). Keep the rail, queue and detail area in that order. Each scrollable panel owns its overflow. Check a long workflow name, a long operator label and an empty queue.
2. Choose a primitive from [ui](../../src/dashboard/components/ui/) for generic controls. Use [shared](../../src/dashboard/components/shared/) for domain actions, empty states, confirmations and media. Keep workflow-specific behavior in its feature. Promote it when another area needs the same interaction.
3. Resolve styles through [index.css](../../src/dashboard/index.css), [dashboard-theme.css](../../src/dashboard/relay/dashboard-theme.css) and [tokens.css](../../src/dashboard/relay/tokens.css). Use existing semantic colors, spacing, radii, focus rings and layer tokens. Reuse `--ds-sidebar-width` for aligned sidebars. Avoid per-screen palettes and arbitrary overlay ordering.
4. [shell.css](../../src/dashboard/relay/shell.css) and [workspace.css](../../src/dashboard/relay/workspace.css) own the frame. Local owners include [search](../../src/dashboard/relay/search.css), [notifications](../../src/dashboard/relay/notifications.css), [logs](../../src/dashboard/relay/log-panel.css) and [settings](../../src/dashboard/components/settings/settings.css).
5. Use [hooks](../../src/dashboard/components/hooks/) and [lib](../../src/dashboard/lib/) for existing resources, notifications and dispatch. Derive view state from the selected run. Keep mutations in user actions. Follow the [source policy](codebase-conventions.md#change-limits).
6. Verify both themes, keyboard focus, Escape, long and empty lists, error states and a 1024 × 720 workspace. Run `npm run build:dashboard` and `node --import tsx windows/check-dashboard.mjs --integrated` with synthetic fixtures. Never capture real HR data for docs.

## Component index

The index lists TSX files by ownership. Open [components](../../src/dashboard/components/) for colocated TypeScript helpers. The editor and demo groups are source inventory only. Their presence does not enable a production feature.

### Application and providers

- [App](../../src/dashboard/App.tsx)
- [lib/workflows-context](../../src/dashboard/lib/workflows-context.tsx)
- [Browser entry](../../apps/dashboard/src/main.tsx)
- [Legacy HTML entry bridge](../../src/dashboard/main.tsx)
- [relay/Toaster](../../src/dashboard/relay/Toaster.tsx)
- [relay/base-toast](../../src/dashboard/relay/base-toast.tsx)

### capture

- [CapturePhotoLightbox](../../src/dashboard/components/capture/CapturePhotoLightbox.tsx)
- [CapturePhotoTile](../../src/dashboard/components/capture/CapturePhotoTile.tsx)
- [modal/ActionRow](../../src/dashboard/components/capture/modal/ActionRow.tsx)
- [modal/CaptureStatusBlock](../../src/dashboard/components/capture/modal/CaptureStatusBlock.tsx)
- [modal/CtaButton](../../src/dashboard/components/capture/modal/CtaButton.tsx)
- [modal/LeftColumn](../../src/dashboard/components/capture/modal/LeftColumn.tsx)
- [modal/RightColumn](../../src/dashboard/components/capture/modal/RightColumn.tsx)
- [modal/ValidationBanner](../../src/dashboard/components/capture/modal/ValidationBanner.tsx)
- [modal/index](../../src/dashboard/components/capture/modal/index.tsx)

### dev

- [UiGallery](../../src/dashboard/components/dev/UiGallery.tsx)
- [rebuild-demo/DemoActions](../../src/dashboard/components/dev/rebuild-demo/DemoActions.tsx)
- [rebuild-demo/DemoActivityReport](../../src/dashboard/components/dev/rebuild-demo/DemoActivityReport.tsx)
- [rebuild-demo/DemoArchive](../../src/dashboard/components/dev/rebuild-demo/DemoArchive.tsx)
- [rebuild-demo/DemoBulkBar](../../src/dashboard/components/dev/rebuild-demo/DemoBulkBar.tsx)
- [rebuild-demo/DemoCapture](../../src/dashboard/components/dev/rebuild-demo/DemoCapture.tsx)
- [rebuild-demo/DemoCatalogView](../../src/dashboard/components/dev/rebuild-demo/DemoCatalogView.tsx)
- [rebuild-demo/DemoContextRail](../../src/dashboard/components/dev/rebuild-demo/DemoContextRail.tsx)
- [rebuild-demo/DemoEvidence](../../src/dashboard/components/dev/rebuild-demo/DemoEvidence.tsx)
- [rebuild-demo/DemoExplorer](../../src/dashboard/components/dev/rebuild-demo/DemoExplorer.tsx)
- [rebuild-demo/DemoFailure](../../src/dashboard/components/dev/rebuild-demo/DemoFailure.tsx)
- [rebuild-demo/DemoIntake](../../src/dashboard/components/dev/rebuild-demo/DemoIntake.tsx)
- [rebuild-demo/DemoLogPanel](../../src/dashboard/components/dev/rebuild-demo/DemoLogPanel.tsx)
- [rebuild-demo/DemoParkResolve](../../src/dashboard/components/dev/rebuild-demo/DemoParkResolve.tsx)
- [rebuild-demo/DemoQueue](../../src/dashboard/components/dev/rebuild-demo/DemoQueue.tsx)
- [rebuild-demo/DemoReceipt](../../src/dashboard/components/dev/rebuild-demo/DemoReceipt.tsx)
- [rebuild-demo/DemoRunIdentity](../../src/dashboard/components/dev/rebuild-demo/DemoRunIdentity.tsx)
- [rebuild-demo/DemoRunStart](../../src/dashboard/components/dev/rebuild-demo/DemoRunStart.tsx)
- [rebuild-demo/DemoRunStartKit](../../src/dashboard/components/dev/rebuild-demo/DemoRunStartKit.tsx)
- [rebuild-demo/DemoSettings](../../src/dashboard/components/dev/rebuild-demo/DemoSettings.tsx)
- [rebuild-demo/DemoShell](../../src/dashboard/components/dev/rebuild-demo/DemoShell.tsx)
- [rebuild-demo/DemoTopBarSurfaces](../../src/dashboard/components/dev/rebuild-demo/DemoTopBarSurfaces.tsx)
- [rebuild-demo/DemoUiKit](../../src/dashboard/components/dev/rebuild-demo/DemoUiKit.tsx)
- [rebuild-demo/DemoVersionBump](../../src/dashboard/components/dev/rebuild-demo/DemoVersionBump.tsx)
- [rebuild-demo/RebuildDemo](../../src/dashboard/components/dev/rebuild-demo/RebuildDemo.tsx)
- [rebuild-demo/demo-shortcuts](../../src/dashboard/components/dev/rebuild-demo/demo-shortcuts.tsx)
- [rebuild-demo/demo-status](../../src/dashboard/components/dev/rebuild-demo/demo-status.tsx)
- [rebuild-demo/demo-ui](../../src/dashboard/components/dev/rebuild-demo/demo-ui.tsx)
- [rebuild-demo/ds/primitives-core](../../src/dashboard/components/dev/rebuild-demo/ds/primitives-core.tsx)
- [rebuild-demo/ds/primitives-data](../../src/dashboard/components/dev/rebuild-demo/ds/primitives-data.tsx)
- [rebuild-demo/ds/primitives-form](../../src/dashboard/components/dev/rebuild-demo/ds/primitives-form.tsx)
- [rebuild-demo/ds/primitives-layout](../../src/dashboard/components/dev/rebuild-demo/ds/primitives-layout.tsx)
- [rebuild-demo/ds/primitives-overlay](../../src/dashboard/components/dev/rebuild-demo/ds/primitives-overlay.tsx)
- [rebuild-demo/ds/primitives-status](../../src/dashboard/components/dev/rebuild-demo/ds/primitives-status.tsx)
- [rebuild-demo/kit-entry](../../src/dashboard/components/dev/rebuild-demo/kit-entry.tsx)

### hooks

- [useOperationQueueContext](../../src/dashboard/components/hooks/useOperationQueueContext.tsx)
- [useTerminalDrawer](../../src/dashboard/components/hooks/useTerminalDrawer.tsx)

### log-panel

- [EditDataTab](../../src/dashboard/components/log-panel/EditDataTab.tsx)
- [EidApprovalBanner](../../src/dashboard/components/log-panel/EidApprovalBanner.tsx)
- [ExportMenu](../../src/dashboard/components/log-panel/ExportMenu.tsx)
- [LogLine](../../src/dashboard/components/log-panel/LogLine.tsx)
- [LogPanel](../../src/dashboard/components/log-panel/LogPanel.tsx)
- [LogStream](../../src/dashboard/components/log-panel/LogStream.tsx)
- [OperationScreenshotsPanel](../../src/dashboard/components/log-panel/OperationScreenshotsPanel.tsx)
- [RunSelector](../../src/dashboard/components/log-panel/RunSelector.tsx)
- [ScreenshotCard](../../src/dashboard/components/log-panel/ScreenshotCard.tsx)
- [ScreenshotLightbox](../../src/dashboard/components/log-panel/ScreenshotLightbox.tsx)
- [ScreenshotTile](../../src/dashboard/components/log-panel/ScreenshotTile.tsx)
- [ScreenshotsPanel](../../src/dashboard/components/log-panel/ScreenshotsPanel.tsx)
- [StepPipeline](../../src/dashboard/components/log-panel/StepPipeline.tsx)
- [ViewDataPanel](../../src/dashboard/components/log-panel/ViewDataPanel.tsx)

### navigation

- [InputRunPanel](../../src/dashboard/components/navigation/InputRunPanel.tsx)
- [NotificationBell](../../src/dashboard/components/navigation/NotificationBell.tsx)
- [RunSettingsMenu](../../src/dashboard/components/navigation/RunSettingsMenu.tsx)
- [SearchBar](../../src/dashboard/components/navigation/SearchBar.tsx)
- [SearchResults](../../src/dashboard/components/navigation/SearchResults.tsx)
- [ShortcutsGuide](../../src/dashboard/components/navigation/ShortcutsGuide.tsx)
- [TopBar](../../src/dashboard/components/navigation/TopBar.tsx)
- [TopBarRunButton](../../src/dashboard/components/navigation/TopBarRunButton.tsx)
- [WorkflowRail](../../src/dashboard/components/navigation/WorkflowRail.tsx)

### oath-upload

- [DuplicateBanner](../../src/dashboard/components/oath-upload/DuplicateBanner.tsx)

### ocr

- [DelegationRow](../../src/dashboard/components/ocr/DelegationRow.tsx)
- [EcRecordView](../../src/dashboard/components/ocr/EcRecordView.tsx)
- [EmptyPagePlaceholder](../../src/dashboard/components/ocr/EmptyPagePlaceholder.tsx)
- [FailedPageCard](../../src/dashboard/components/ocr/FailedPageCard.tsx)
- [OathRecordView](../../src/dashboard/components/ocr/OathRecordView.tsx)
- [OcrReviewPane](../../src/dashboard/components/ocr/OcrReviewPane.tsx)
- [PrepReviewFormCard](../../src/dashboard/components/ocr/PrepReviewFormCard.tsx)
- [PrepReviewMultiPair](../../src/dashboard/components/ocr/PrepReviewMultiPair.tsx)
- [PrepReviewPageLayout](../../src/dashboard/components/ocr/PrepReviewPageLayout.tsx)
- [PrepReviewPair](../../src/dashboard/components/ocr/PrepReviewPair.tsx)
- [PrepReviewPersonSection](../../src/dashboard/components/ocr/PrepReviewPersonSection.tsx)
- [RecordScreenshotStrip](../../src/dashboard/components/ocr/RecordScreenshotStrip.tsx)
- [VerifyRecordView](../../src/dashboard/components/ocr/VerifyRecordView.tsx)
- [shared/MatchWarnings](../../src/dashboard/components/ocr/shared/MatchWarnings.tsx)
- [shared/RecordField](../../src/dashboard/components/ocr/shared/RecordField.tsx)

### overview

- [OverviewPanel](../../src/dashboard/components/overview/OverviewPanel.tsx)

### queue-panel

- [ApprovalDelegationFooterActions](../../src/dashboard/components/queue-panel/ApprovalDelegationFooterActions.tsx)
- [DeleteAllButton](../../src/dashboard/components/queue-panel/DeleteAllButton.tsx)
- [EntryItem](../../src/dashboard/components/queue-panel/EntryItem.tsx)
- [OperationCancelButton](../../src/dashboard/components/queue-panel/OperationCancelButton.tsx)
- [OperationFooterActions](../../src/dashboard/components/queue-panel/OperationFooterActions.tsx)
- [OperationRow](../../src/dashboard/components/queue-panel/OperationRow.tsx)
- [QueueEmptyCta](../../src/dashboard/components/queue-panel/QueueEmptyCta.tsx)
- [QueuePanel](../../src/dashboard/components/queue-panel/QueuePanel.tsx)
- [QueueRowCard](../../src/dashboard/components/queue-panel/QueueRowCard.tsx)
- [QueueRows](../../src/dashboard/components/queue-panel/QueueRows.tsx)
- [QueueSortDropdown](../../src/dashboard/components/queue-panel/QueueSortDropdown.tsx)
- [RetryAllButton](../../src/dashboard/components/queue-panel/RetryAllButton.tsx)
- [RowFooter](../../src/dashboard/components/queue-panel/RowFooter.tsx)
- [StatPills](../../src/dashboard/components/queue-panel/StatPills.tsx)
- [StatusCounts](../../src/dashboard/components/queue-panel/StatusCounts.tsx)
- [StopAllButton](../../src/dashboard/components/queue-panel/StopAllButton.tsx)
- [group-row-base](../../src/dashboard/components/queue-panel/group-row-base.tsx)
- [operation-queue-view](../../src/dashboard/components/queue-panel/operation-queue-view.tsx)
- [operation-row-variants](../../src/dashboard/components/queue-panel/operation-row-variants.tsx)

### run-modal

- [LaunchLayout](../../src/dashboard/components/run-modal/LaunchLayout.tsx)
- [RunLauncher](../../src/dashboard/components/run-modal/RunLauncher.tsx)
- [RunModal](../../src/dashboard/components/run-modal/RunModal.tsx)
- [SharePointDownloadButton](../../src/dashboard/components/run-modal/SharePointDownloadButton.tsx)

### settings

- [AccountSettings](../../src/dashboard/components/settings/AccountSettings.tsx)
- [AiAssistSection](../../src/dashboard/components/settings/AiAssistSection.tsx)
- [ConfigurationFaultBanner](../../src/dashboard/components/settings/ConfigurationFaultBanner.tsx)
- [DuoSetup](../../src/dashboard/components/settings/DuoSetup.tsx)
- [ReferencePanels](../../src/dashboard/components/settings/ReferencePanels.tsx)
- [SettingsDialog](../../src/dashboard/components/settings/SettingsDialog.tsx)
- [SettingsField](../../src/dashboard/components/settings/SettingsField.tsx)
- [SettingsNav](../../src/dashboard/components/settings/SettingsNav.tsx)
- [WorkspaceField](../../src/dashboard/components/settings/WorkspaceField.tsx)

### shared

- [AppErrorBoundary](../../src/dashboard/components/shared/AppErrorBoundary.tsx)
- [BumpButton](../../src/dashboard/components/shared/BumpButton.tsx)
- [ConfirmDialog](../../src/dashboard/components/shared/ConfirmDialog.tsx)
- [DeleteButton](../../src/dashboard/components/shared/DeleteButton.tsx)
- [EmptyState](../../src/dashboard/components/shared/EmptyState.tsx)
- [IconActionButton](../../src/dashboard/components/shared/IconActionButton.tsx)
- [MediaLightbox](../../src/dashboard/components/shared/MediaLightbox.tsx)
- [PdfPagePreview](../../src/dashboard/components/shared/PdfPagePreview.tsx)
- [RetryButton](../../src/dashboard/components/shared/RetryButton.tsx)
- [RowCancelButton](../../src/dashboard/components/shared/RowCancelButton.tsx)
- [ShortcutList](../../src/dashboard/components/shared/ShortcutList.tsx)
- [WorkerStepper](../../src/dashboard/components/shared/WorkerStepper.tsx)
- [useConfirm](../../src/dashboard/components/shared/useConfirm.tsx)

### terminal-drawer

- [AddWorkerButton](../../src/dashboard/components/terminal-drawer/AddWorkerButton.tsx)
- [BrowserChip](../../src/dashboard/components/terminal-drawer/BrowserChip.tsx)
- [LiveIndicator](../../src/dashboard/components/terminal-drawer/LiveIndicator.tsx)
- [TerminalDrawer](../../src/dashboard/components/terminal-drawer/TerminalDrawer.tsx)
- [WorkflowBox](../../src/dashboard/components/terminal-drawer/WorkflowBox.tsx)

### ui

- [calendar](../../src/dashboard/components/ui/calendar.tsx)
- [context-menu](../../src/dashboard/components/ui/context-menu.tsx)
- [dialog](../../src/dashboard/components/ui/dialog.tsx)
- [dropdown-menu](../../src/dashboard/components/ui/dropdown-menu.tsx)
- [popover](../../src/dashboard/components/ui/popover.tsx)
- [resizable](../../src/dashboard/components/ui/resizable.tsx)
- [scroll-area](../../src/dashboard/components/ui/scroll-area.tsx)
- [tooltip](../../src/dashboard/components/ui/tooltip.tsx)

### workflow-modifier

- [DataBankSidebar](../../src/dashboard/components/workflow-modifier/DataBankSidebar.tsx)
- [EditorSidebar](../../src/dashboard/components/workflow-modifier/EditorSidebar.tsx)
- [SchemeHotspot](../../src/dashboard/components/workflow-modifier/SchemeHotspot.tsx)
- [TokenTemplateInput](../../src/dashboard/components/workflow-modifier/TokenTemplateInput.tsx)
- [WorkflowEditorScreen](../../src/dashboard/components/workflow-modifier/WorkflowEditorScreen.tsx)
- [WorkflowModifierPage](../../src/dashboard/components/workflow-modifier/WorkflowModifierPage.tsx)
- [graph/DataBankOpDialog](../../src/dashboard/components/workflow-modifier/graph/DataBankOpDialog.tsx)
- [graph/DataBankPalette](../../src/dashboard/components/workflow-modifier/graph/DataBankPalette.tsx)
- [graph/GraphCanvas](../../src/dashboard/components/workflow-modifier/graph/GraphCanvas.tsx)
- [graph/NodeInspector](../../src/dashboard/components/workflow-modifier/graph/NodeInspector.tsx)
- [graph/edges/edge-registry](../../src/dashboard/components/workflow-modifier/graph/edges/edge-registry.tsx)
- [graph/nodes/ActionNode](../../src/dashboard/components/workflow-modifier/graph/nodes/ActionNode.tsx)
- [graph/nodes/DelegationNodes](../../src/dashboard/components/workflow-modifier/graph/nodes/DelegationNodes.tsx)
- [graph/nodes/IntentNodes](../../src/dashboard/components/workflow-modifier/graph/nodes/IntentNodes.tsx)
- [graph/nodes/LaneShell](../../src/dashboard/components/workflow-modifier/graph/nodes/LaneShell.tsx)
- [graph/nodes/NodeFrame](../../src/dashboard/components/workflow-modifier/graph/nodes/NodeFrame.tsx)
- [graph/nodes/OpsLaneNode](../../src/dashboard/components/workflow-modifier/graph/nodes/OpsLaneNode.tsx)
- [graph/nodes/RowNode](../../src/dashboard/components/workflow-modifier/graph/nodes/RowNode.tsx)
- [graph/nodes/StepNode](../../src/dashboard/components/workflow-modifier/graph/nodes/StepNode.tsx)

# Workflow Delegation Map

Use [dashboard operations](../guides/dashboard-operations.md) for live controls and [roster checks](../guides/roster-checks.md) for CRM offer stages and employee IDs. See the [system checks](../engineering/workspaces.md#page-state-and-confirmation) for site-specific confirmation rules.

This directory describes what each workflow does, which row archetype it emits, and how delegation appears in the dashboard after the workflow runtime migration.

Queue rows render from `WorkflowRunProjection` plus per-workflow `runtimePolicy`. Operator actions flow through `performWorkflowAction`. The docs here describe the resulting behavior: what appears in the queue, what appears in batch view, which workflow owns the work, and what cancel/retry means for that scope.

## Workflow Pages

| Workflow | Page | Primary shape |
|---|---|---|
| Oath Signature | [oath-signature.md](oath-signature.md) | EID signer rows, grouped for input/fan-out surfaces |
| Oath Upload | [oath-upload.md](oath-upload.md) | Single ticket row that waits for signer rows |
| OCR | [ocr.md](ocr.md) | Preview |
| Emergency Contact | [emergency-contact.md](emergency-contact.md) | OCR preview into final contact rows |
| OnBase Import | [onbase.md](onbase.md) | OCR preview into per-person import rows |
| Person Lookup | [person-lookup.md](person-lookup.md) | Single direct row; delegated utility rows group even when one |
| I9 Lookup | [i9-lookup.md](i9-lookup.md) | Delegated-only utility lookup |
| CRM Doc Download | [crm-doc-download.md](crm-doc-download.md) | Single utility download |
| SharePoint Download | [sharepoint-download.md](sharepoint-download.md) | Single utility download |
| Separations | [separations.md](separations.md) | Batch-capable daemon workflow |
| Onboarding | [onboarding.md](onboarding.md) | Batch-capable daemon workflow |
| Work Study | [work-study.md](work-study.md) | Single UCPath workflow |
| Kronos Reports | [kronos-reports.md](kronos-reports.md) | Batch-capable report workflow |
| Comp Update, Salary Cost Transfer and Kronos Pay Rule | [Payroll](payroll.md) | Employee and job decisions, write gates and receipts |
| Process EID | [Roster checks](person-lookup.md#process-eid) | Per-transaction read-only lookup |
| I-9 Check | [Identity checks](i9-lookup.md#read-only-boundaries) | Per-person verification |
| Adding workflows | [adding-workflows.md](adding-workflows.md) | Checklist |

## Source Map

- [Workflow catalog](../../packages/workflows/src/catalog.ts), [input contracts](../../packages/contracts/src/input-run-registry.ts) and [upload options](../../apps/dashboard/src/lib/run-modal-registry.ts)
- [Queue surfaces](../../packages/domain/src/queue-surfaces.ts), [projections](../../packages/domain/src/workflow-runtime/projection.ts) and [dashboard components](../engineering/frontend-map.md#compare-related-views)
- [HTTP actions](../../apps/server/src/http/routes/ops.ts), [target resolution](../../packages/operations/src/control/actions/resolve-targets.ts) and [dispatch](../../packages/operations/src/control/actions/perform-workflow-action.ts)
- [Cancellation](../../packages/runtime/src/control/cancel.ts), [retry](../../packages/operations/src/control/ops/retry.ts), [deletion](../../packages/runtime/src/control/delete.ts) and [OCR discard](../../packages/operations/src/control/ocr/discard.ts)
- [OCR processing](../../packages/operations/src/ocr/) and [parent dependencies](../../packages/runtime/src/task-store/child-state.ts)

## Row Units

Keep [row shape](../engineering/workflow-vocabulary.md#the-row-archetypes), delegation and subject independent. Single rows represent individual attempts. A preview can support inspection or gate approval. An operation groups members under a coordinator. For labels, footers, badges and renderer choices, see the [frontend map](../engineering/frontend-map.md#compare-related-views).

## Global Queue Surface Algorithm

The [queue builder](../../packages/domain/src/queue-surfaces.ts) pairs visible preview and operation anchors with their members by parent run ID. It recognizes legacy batch anchors. Without an anchor, multiple siblings form an operation. A lone child stays separate unless workflow policy groups it. For example, [Person Lookup](../../packages/workflows/src/definitions/person-lookup/workflow.ts) sets `alwaysOperationDelegatedMembers` for delegated lookups. A direct single lookup stays flat.

Grouping does not determine cancellation scope. Check the selected action, target run and descendants.

## Global Action Map

| Action | Where it appears | Endpoint | Scope | Effect |
|---|---|---|---|---|
| Start from upload | [Upload workflows](../../packages/domain/src/dashboard-run-surfaces.ts) | `/api/ocr/prepare`, `/api/ocr/reupload` or `/api/oath-upload/start` | Selected PDFs and form options | Full processing uses OCR preparation. Oath upload-only goes directly to filing. |
| Start from typed input | [Input workflows](../../packages/domain/src/dashboard-run-surfaces.ts) | `/api/runs/plan` and `/api/runs/start` | Checked draft and plan token | See [planning, rerun and direct enqueue](../guides/dashboard-operations.md#local-powershell-reference). |
| Cancel a queued or running row | Row footer | `/api/cancel-queued` | Item, attempt and current status | Dispatches to queued or running cancellation. If the task is missing, a run with descendants can resolve to those descendants. |
| Cancel OCR preparation | Preview or proxy row | `/api/cancel-queued` with OCR context | OCR session and run | Routes to discard with parent context when available. |
| Cancel operation descendants | Operation controls | `/api/cancel-queued` | Tree with `treeExcludeRoots` | Targets active descendants and excludes the root. |
| Stop visible active rows | Queue toolbar | `/api/cancel-active-bulk` | Explicit pending and running items | Check the success count and individual errors. |
| Stop workers | Drawer or workflow controls | `/api/daemon/stop-instance` or `/api/daemon/stop` | One instance or the workflow | See [stop scope and forced shutdown](../guides/dashboard-operations.md#monitor-and-decide). |
| Kill browser | Session/worker controls. | `/api/browser/kill` | Recorded browser process only. | Sends kill command/SIGTERM for browser process. Does not by itself mark an entire delegation tree cancelled. |
| Retry one row | Failed/cancelled row footer. | `/api/retry` | One row/task, preserving parent batch context when known. | Use the original SQLite task input. Missing original input on an existing task blocks retry. Only eligible missing-task cases allow tracker reconstruction. I-9 Check forbids it. See [OCR retry](ocr.md#approval-and-retry-ownership) and [SharePoint](sharepoint-download.md#download-sequence). |
| Retry group | Batch/delegation group footer. | `/api/retry-bulk` | Members passed by the group. | Retries each eligible member. Group retry is member retry, not a special parent transaction. |
| Delete one row | Terminal row footer | `/api/delete-entry` | Resolved row and related targets | Refuses an active task in the subtree and records a deletion manifest. |
| Delete group | Batch/delegation group footer or queue toolbar. | `/api/delete-bulk` | Members passed by caller or visible entries. | Bulk version of delete. OCR discard also calls delegated-child cleanup for that run. |
| Bump queued row | Pending row footer. | `/api/queue/bump` | One queued task. | Moves pending task earlier/later according to queue bump logic. |
| OCR approve | OCR preview/approval UI. | `/api/ocr/approve-batch` | Selected OCR records. | Enqueues target workflow children, pre-emits child pending rows, writes OCR approved/done, records dependencies when there is an upstream parent. |
| OCR discard | OCR preview/queue cancel. | `/api/ocr/discard-prepare` | One OCR preview file/run. | Cancels that file's OCR chain and removes delegated children for that run. |
| OCR retry page | OCR preview page action. | `/api/ocr/retry-page` | One OCR page. | Re-runs OCR for that page/session. |
| OCR re-OCR whole PDF | OCR preview action. | `/api/ocr/reocr-whole-pdf` | One OCR session/PDF. | Re-runs OCR for the PDF/session. |
| OCR force research | OCR preview action. | `/api/ocr/force-research` | One OCR record/session path. | Forces lookup/research path for unresolved OCR data. |
| OCR reupload | Run modal when existing preview file is replaced. | `/api/ocr/reupload` | One OCR preview/session. | Replaces source PDF and reruns preview path. |
| Edit and resume | Editable workflow detail fields. | `/api/run-with-data` | One failed/cancelled row with edited data. | Re-enqueues with `prefilledData`; used mostly by workflows with editable detail fields such as Separations. |

## Cancellation And Dependency Rules

| Situation | Current behavior |
|---|---|
| Cancel one queued child | Only that child task is cancelled. Parent dependency state becomes `cancelled`; if every dependency is either satisfied or cancelled, the parent can release. Sibling children continue. |
| Cancel one running child | Requests cancellation of that attempt. Check settlement before treating it as stopped. Siblings continue unless also targeted. |
| Child fails | Dependency policy decides parent effect. Oath Upload approval dependencies use `block_parent`, so failed signature children block the parent until retried/resolved. |
| Child is cancelled | Dependency is marked `cancelled`, not `failed`. Parent may release if no unsatisfied or failed dependencies remain. |
| Parent/root cancel through normal row cancel | Direct cancellation targets the task. A missing task can fall back to descendant cancellation, and OCR preparation has a separate discard path. |
| Parent/tree cancel through task-store helper | `requestCancelParentAndChildren()` can mark the parent cancelling/cancelled and cancel pending dependency children with cascade cancel enabled. This is task-store behavior, not every dashboard button. |
| OCR preview discard | This is the strongest file-scope cancel path. It aborts OCR, deletes delegated children for that OCR run, writes the preview as discarded, and mirrors discarded to the upstream parent when known. |
| Daemon stop | Stops processing. It is not the same as "cancel this workflow tree". Rows can remain cancelled/failed/queued based on where the daemon stopped and which tracker events were written. |
| Retry child | Re-enqueues that child and preserves parent/batch context. For dependency children, retry can let a blocked/waiting parent resume after the child reaches a good terminal state. |
| Delete child | Removes dashboard/tracker visibility for that child and task subtree. It is cleanup, not business approval. |

## Workflow Inventory

| Workflow | Archetype | Start paths | Queue row when direct | Delegates to | Batch view members | Notes |
|---|---|---|---|---|---|---|
| Oath Signature | `single` workflow; policy groups input/fan-out rows | Input run, OCR approve fan-out. | One-member or multi-member batch surface containing EID signer rows. | None. OCR approval enqueues signer rows directly. | Signer rows, one per EID. | EID-only; no PDF branch and no self-delegation. |
| Oath Upload | `single` | Upload run and OCR approve document fan-out. | Root/ticket single row using the same row through the ServiceNow flow. | None. It waits on oath-signature rows produced by OCR approval. | Signature/OCR children live under the OCR prep operation, not under an oath-signature PDF batch. | Full mode waits for all signer item ids before filing; upload-only skips the wait. |
| OCR | `preview` | OCR upload run, Oath/Emergency upload run, retry/reupload. | Preview/approval row. | SharePoint roster download, Person Lookup, then target workflow after approval. | OCR records and utility children depending stage. | OCR is not a batch row; delegated Person Lookup children batch even when only one lookup exists. |
| Emergency Contact | `batch` | Emergency Contact upload run through OCR approval. | OCR preview row first; final rows are emergency-contact daemon rows. | OCR preview, EID/verification utilities, final emergency-contact rows. | Contact/person rows after approval. | Final rows use editable contact detail fields. |
| Person Lookup | `single` | Input run, OCR utility child. | Normal row if direct. | None. | If OCR-created, delegated lookup rows group as a batch surface even for one lookup. | Resolves EID/person data and derives active status. Retired `eid-lookup` and `active-check` rows are hidden from dashboard workflow lists/counts. |
| I9 Lookup | `single` | Delegated only. | No dashboard start surface. | None. | Delegated signer-lookup rows, grouped even when one. | Category is `Search`; resolves who signed I-9 Section 2. |
| CRM Doc Download | `single` | Input run, daemon loader. | Normal row. | None. | Usually none. | Retry uses normal retry path. |
| Process EID | `single` | Worksheet label or roster path | One lookup per eligible row | None | Roster lookups when grouped | [Results and exceptions](../guides/roster-checks.md#look-up-ucpath-employee-ids) stay separate from file updates. |
| SharePoint Download | `single` | SharePoint UI/API, OCR roster-download child. | Normal/in-process row if direct. | None. | If OCR-created, delegated utility member under OCR preview. | Retry is special-cased by sharepoint download spec id. |
| Separations | `single` (declared archetype); multi-doc input runs render as a *batch surface* via `rowShape` | Input run, daemon loader. | Normal rows per separation/doc/person. Multiple inputs can group as a daemon batch. | Conditional Person Lookup for [identity review](separations.md#identity-and-job-selection). | Separation rows. | Has editable detail fields and edit-and-resume. |
| OnBase Import | `batch` | Upload run (OCR approve fan-out). | OCR preview row (operation coordinator) first; per-person import rows after approval. | OCR preview, EID lookup utilities, final onbase import rows. | Import rows, one per person/page. | `inputSubject: eid`, `code: ob`. Multiple PDFs merged into one combined document. |
| Onboarding | `batch` | Input run, daemon loader/API. | Normal rows per onboarding record; multiple inputs can group as daemon batch. | None. | Onboarding rows. | Multi-system workflow: CRM, UCPath, I-9. |
| Work Study | `single` | Daemon loader/API. | Normal row. | None. | None unless launched in a batch. | Direct UCPath transaction workflow. |
| Kronos Reports | `batch` | Workflow exists; not in generic dashboard loader. | Normal/batch rows when run by its own path. | None. | Kronos report rows. | Not currently exposed by upload-run or input-run registries. |

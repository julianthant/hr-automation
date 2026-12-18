# Separations Workflow

## What It Does

Separations processes separation records across Kuali, Kronos, and UCPath. It extracts separation data, verifies UCPath job summary data, checks Kronos, performs the UCPath transaction, and finalizes the Kuali side.

## Delegation Model

Each document has one `single` row. Multiple documents can share a batch surface. The [handler](../../packages/workflows/src/definitions/separations/workflow.ts) can delegate a read-only Person Lookup during identity review.

## Identity and job selection

- Extract the live Kuali document even on resume. Stop at Task 2 and require evidence of the completed Task 1 transaction. On the normal path compare the Kuali name with Workforce Job Summary. A close spelling variant can update the Kuali name field. For a materially different name or an incomplete ID with no job result, resolve by name. A complete eight-digit ID with no result fails without delegation.
- A failed lookup or invalid result stops the run. The same ID verifies the match. A different ID pauses this document for operator approval before proceeding. An approved rerun trusts the reviewed EID. Prefilled and skip modes can bypass the initial name check. Keep the job and receipt checks independent. See [resolution tests](../../tests/unit/workflows/separations/resolve-eid.test.ts).
- Require record, position and job code. The [job rules](../../packages/domain/src/separation-job.ts) reject conflicting STDT titles in Kuali comments and Student Title Code. A unique title match may be inactive. With no exact title match the picker can select the sole job or the only student job. With no hint it can use the only active job. Stop on unresolved ambiguity.

## Dates, duplicates and writes

Search New Kronos from the first of the month before the original separation date through today. Never Started Employment and known non-HDH departments can skip the timecard and retain Kuali dates. A failed read or an open timecard with no physical punch stops processing. Use the last physical punch for Last Day Worked. The separation date includes any later sick or holiday pay. Reject future dates and use the following day as the termination effective date.

Check SS Smart HR after resolving dates. A prefilled number or a request to skip submission still needs a matching receipt. Ignore prior effective dates. Prefer a unique match on EID, employment record, position and effective date. See [transaction tests](../../tests/unit/workflows/separations/transaction-check.test.ts) and [receipt tests](../../tests/unit/systems/ucpath/separation-receipt.test.ts).

- **Pending** requires matching Comments and Initiator Comments. Both comparisons allow a different Kuali form number if the remaining text agrees. Reuse the matching transaction without sweeping unrelated drafts.
- **Approved** can be reused despite a comment difference. When a UCPath dialog blocks opening the job form and no verified job match exists, the [driver](../../packages/systems/src/ucpath/ss-smart-hr.ts) can reuse a single same-date approved detail receipt. Multiple such receipts require review. Treat this fallback as weaker evidence, especially for concurrent jobs. Reuse skips creation and queues a duplicate note for Kuali.
- If submission reports success without a number, [recover the receipt](../../packages/workflows/src/definitions/separations/steps/ucpath-transaction.ts) by job and effective date. Failure to recover stops finalization. A failed submit that returns a blank number can instead reach a blank Kuali save before the run fails. Reconcile both systems before retrying.

**Dry runs can edit the open Kuali form.** Name correction and timekeeper entry can run before the dry-run return. The run skips the department fill step, pending deletion, final date corrections, UCPath transaction and Kuali finalization. See [dry-run tests](../../tests/unit/workflows/separations/dry-run.test.ts). For a live run verify the Last Date Worked override, both comment fields and the job-specific receipt, then [reopen Kuali to verify persistence](../engineering/workspaces.md#page-state-and-confirmation).

## Queue Behavior

| Source | Queue row | Title | Footer/subtitle | Batch view | Actions |
|---|---|---|---|---|---|
| Input run / daemon loader | Normal row per separation record (`single` archetype); a multi-doc input run renders as a daemon batch surface (batch anchor + `batch-member` rows) via `rowShape`. | Person/name/doc/EID subject. | Normal footer. | Member rows for each separation record. | Cancel/retry/delete per row, group retry/delete, edit-and-resume via `/api/run-with-data` for editable fields. |

# Separations Workflow

## What It Does

Separations processes separation records across Kuali, Kronos, and UCPath. It extracts separation data, verifies UCPath job summary data, checks Kronos, performs the UCPath transaction, and finalizes the Kuali side.

## Delegation Model

Each document has one `single` row. Multiple documents can share a batch surface. The [handler](../../packages/workflows/src/definitions/separations/workflow.ts) can delegate a read-only Person Lookup during identity review.

## Identity and job selection

- Extract the live Kuali document even on resume. Stop at Task 2 and require evidence of the completed Task 1 transaction. On the normal path compare the Kuali name with Workforce Job Summary. A close spelling variant can update the Kuali name field. For a materially different name or an incomplete ID with no job result, resolve by name. A complete eight-digit ID with no result fails without delegation.
- A failed lookup or invalid result stops the run. The same ID verifies the match. A different ID pauses this document for operator approval before proceeding. An approved rerun trusts the reviewed EID. Prefilled and skip modes can bypass the initial name check. Keep the job and receipt checks independent. See [resolution tests](../../tests/unit/workflows/separations/resolve-eid.test.ts).
- Require employment record and position. With concurrent jobs, resolve the Kuali title against the available assignments. Stop if the target cannot be established. A sole job may have a different title. Do not infer the job from free-text comments.

## Dates, duplicates and writes

Search New Kronos from the first of the month before the original separation date through today. Never Started Employment and known non-HDH departments can skip the timecard and retain Kuali dates. A failed read or an open timecard with no physical punch stops processing. Use the last physical punch for Last Day Worked. The separation date includes any later sick or holiday pay. Reject future dates and use the following day as the termination effective date.

After resolving dates, verify prior terminations by EID, record, position, effective date and canonical Comments and Initiator Comments. A copied transaction number alone cannot authorize reuse. Reuse a matching pending transaction without deleting other jobs' drafts. For a matching approved termination, skip creation and queue a duplicate note for Kuali. See [transaction tests](../../tests/unit/workflows/separations/transaction-check.test.ts) and [receipt checks](../../packages/systems/src/ucpath/ss-smart-hr.ts).

**Dry runs can edit the open Kuali form.** Name correction and timekeeper entry can run before the dry-run return. The run skips the department fill step, pending deletion, final date corrections, UCPath transaction and Kuali finalization. See [dry-run tests](../../tests/unit/workflows/separations/dry-run.test.ts). For a live run verify the Last Date Worked override, both comment fields and the job-specific receipt, then [reopen Kuali to verify persistence](../engineering/workspaces.md#page-state-and-confirmation).

## Queue Behavior

| Source | Queue row | Title | Footer/subtitle | Batch view | Actions |
|---|---|---|---|---|---|
| Input run / daemon loader | Normal row per separation record (`single` archetype); a multi-doc input run renders as a daemon batch surface (batch anchor + `batch-member` rows) via `rowShape`. | Person/name/doc/EID subject. | Normal footer. | Member rows for each separation record. | Cancel/retry/delete per row, group retry/delete, edit-and-resume via `/api/run-with-data` for editable fields. |

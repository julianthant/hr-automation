# Check offers and employee IDs

Use only the roster, worksheet and records covered by the operator's request. Live CRM and UCPath access belongs to operator work. Keep searches read-only. A request for a report does not include changing a roster or submitting transactions. Keep private rows, links, screenshots, downloads and account details in the approved workspace. Use aggregate counts for shared updates.

## Audit CRM offer stages

This is a manual ACT CRM audit. Person Lookup uses CRM for identity checks. Onboarding can create records and CRM Doc Download retrieves documents. None of these is a roster-wide offer status report.

1. Check roster notes and the UCPath transaction column first. Skip CRM for rows marked archived, including declined or withdrawn offers. Use the roster label `Declined (Archived)`. For a row with a transaction number use `Entered in UCPath (Hired)`. That label alone cannot establish [approval](../workflow/onboarding.md#drafts-and-receipts). Flag conflicting evidence for review without searching or overwriting the row.
2. For remaining active rows, search the onboarding records by email. If there is no matching record, try the legal name when available. Verify the candidate and appointment before using a result. Ignore headings and empty rows. Check **Offer Sent On** and **Process Stage** for the newest matching record. Use the latest valid offer date when it establishes the ordering. Resolve ties, missing dates or multiple possible identities before assigning a stage.
3. Copy the exact stage, including `Offer Letter Sent`, `Record Created`, `Campus Forms Pending Approval` or `Account Creator Notified`. Use `No Offer in CRM` only after the applicable searches complete and show no matching record. An expired session, blank page, incomplete search or unreadable stage is unresolved. The [CRM adapter](../../packages/systems/src/crm/onboarding-records.ts) exposes search fields, but an empty row array alone cannot prove the page loaded.
4. Reconcile the total with counts for archived, entered, each active stage, confirmed absence and unresolved rows. In the private report list active exceptions by roster row with the stage, offer date when available and follow-up needed.

For a requested roster update, reuse **Offer Letter Status** or add it in an unused column. Check the header before writing. Column 31 is a convention only. Leave unresolved cells unchanged.

## Look up UCPath employee IDs

1. In the [dashboard](dashboard-operations.md#start-and-review-a-run), choose **Process EID**. Enter one worksheet label for the most recently modified local onboarding `.xlsx`, or a full path to a single-sheet `.xlsx` or a `.csv`. Verify the intended source first. A workbook with several tabs needs a unique sheet selection. A path alone cannot choose a tab. CSV has one table. The [typed input](../../packages/contracts/src/inputs/parsers.ts) accepts one label or path per run.
2. Check the [roster](../../packages/workflows/src/definitions/process-eid/roster.ts). One of the first 20 rows must contain **Lived Name**, **Transaction Number** and **EID** or **UCPath ID** together. **Legal Name** can supply a missing lived name. The loader selects transactions starting with T followed by at least four digits and an empty ID or a recognized placeholder such as `Pending`, `Requested`, `Not found`, `N/A` or `New`. It skips assigned numeric IDs. Resolve malformed values, missing names and duplicate transactions at the source. Duplicate transaction conflicts fail affected lookups even if another row already has an ID.
3. Review the expanded count and start only the intended lookups. The [workflow](../../packages/workflows/src/definitions/process-eid/workflow.ts) uses the exact transaction in [SS Smart HR Transactions](../../packages/systems/src/ucpath/ss-smart-hr.ts). It checks a direct detail page or the exact grid row, reads approval status and the routing strip, then compares the hire name with the roster. It records results and can capture private screenshots. It does not write IDs back to the roster.
4. Check each attempt's execution status **before** using its result. Reconcile sheet, row, transaction, name match, approval status and effective date. A name mismatch clears the ID and fails the row even though the result field can say `Not found`. Keep failures, cancellations, conflicts and unreadable evidence separate from completed lookups. After a correction to the roster, plan from the corrected source. Retry can reuse the original input.

| Completed result | Interpretation and output |
| --- | --- |
| Found | A numeric ID was read for the matched person. The routing parser accepts five or more digits. Verify the expected eight-digit UCPath ID before copying it as text. Flag unexpected formats for review. |
| Pending | The transaction exists with a blank, NEW or PENDING ID. Retain the actual approval status separately. Leave the ID pending or requested according to the roster convention. |
| Not found | No exact transaction matched. Check the source transaction number. Leave the ID unchanged. |

Summarize counts and exceptions. A requested private detail report can include roster sheet and row, lived name, transaction, approval status, result and verified ID where present. For an update, match **UCPath ID** or **Employee ID** by header. Column T is only a convention. Preserve existing assignments and leave failed or ambiguous rows unchanged.

## Deliver requested files

Keep the original intact unless the requested change includes editing it. Preserve sheet names, row order, formulas, formatting and unrelated columns in the workbook. When both formats are requested, deliver the updated `.xlsx` and the corresponding table as `.csv`. Reopen the outputs, check identifiers as text and reconcile row and status counts. Return the files or private links only to the intended operator. Never paste personal paths or records into repository notes, issue reports or shared logs.

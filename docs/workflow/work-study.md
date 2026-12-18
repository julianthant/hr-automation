# Work Study Workflow

## What It Does

Work Study performs a direct UCPath work-study transaction for one employee.

Stages: `ucpath-auth`, `active-status`, `kronos-clock-in`, `transaction`. A filing needs a verified New Kronos In punch in the current Pacific calendar month between the requested effective date and today.

## Delegation Model

Work Study does not delegate to another workflow. It is a single-row workflow unless launched by a caller that groups multiple work-study inputs.

## Resolving an effective-date rejection

1. If PayPath says the requested date precedes the employee’s most recent hire date and displays that date, use the displayed date for the corrected submission.
2. If PayPath says the date precedes the position’s first effective date and gives no date, open **Workforce Job Summary** in the same UCPath window and search by **Empl ID**. Match the employment record from PayPath in **Job Information**. Use the **Effective Date** of the most recent **Hire** row for that record. If the matching hire row cannot be verified, leave the date unresolved.
3. Refile only after confirming the original attempt stopped before submission. Return to PayPath, confirm the same EID, employment record, and position, enter the corrected effective date, and check the new transaction ID and request status. If PayPath rejects that date too, capture the message for review.

## Queue Behavior

| Source | Queue row | Title | Footer/subtitle | Batch view | Actions |
|---|---|---|---|---|---|
| Daemon loader/API | Normal single row. | Person/name/EID subject. | Normal footer. | None unless launched in a parent batch. | Cancel/retry/delete per row. |

## Verification modes

The [handler](../../packages/workflows/src/definitions/work-study/workflow.ts) checks the UCPath assignment and HR status. Verify-only stops after that check. Transaction audit mode checks the Kronos clock-in only. Filing requires an active assignment and the current-month punch. Dry runs can fill PayPath and check that Save and Submit is enabled. A live submission requires the [PayPath receipt](payroll.md#comp-update).

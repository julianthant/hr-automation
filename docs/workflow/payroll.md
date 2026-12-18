# Payroll decisions and receipts

## Comp Update

The [handler](../../packages/workflows/src/definitions/comp-update/workflow.ts) requires a single active HDH assignment and a verified record and position. Check the [history](../../packages/workflows/src/definitions/comp-update/eligibility.ts) in date and sequence order. Reject duplicate sequences or unreadable rates. Start with the first STDT 3 hire, rehire or promotion into the title. The increase takes effect 71 days later, after ten full weeks. A promotion to STDT 4, lateral transfer, changed position or rate stops the increase. The employee must still be STDT 3.

Stop for a future date, no worked hours from that date through today or no In punch in the current Pacific month within that window. For a new PayPath request, recheck the date after the tab reload, confirm the existing $18.00 rate, then verify PAY/EQU, $18.25 and both comments. Dry runs prepare the form without reserving or submitting.

Before live submission the handler exclusively reserves the EID, record and effective date. Reuse a verified receipt. A changed date or unfinished reservation requires review. The [PayPath receipt](../../packages/systems/src/ucpath/paypath.ts) must identify the employee and record and show the same P transaction ID on both submission and approval lines, Submitted workflow and Pending Approval or Approved request. See [eligibility and retry tests](../../tests/unit/workflows/comp-update.test.ts) and [Work Study](work-study.md) for the separate filing rules.

## Salary Cost Transfer

1. [Search](../../packages/systems/src/ucpath/salary-cost-transfer.ts) by Earns End Date from the effective date through today. Resolve exactly one employment record for the requested position. Check the employee, record, dates and search mode after lookup.
2. Require a single page of payroll results and pair every dated checkbox with one position cell. Clear defaults and verify the selection after each change. Stop if a row moves or another position becomes selected. Confirm all and only the requested position's rows. Dry runs stop here.
3. The [workflow](../../packages/workflows/src/definitions/salary-cost-transfer/workflow.ts) reserves the item before Save. A previous reservation requires review even if no draft ID was recorded. Keep the same editable SCT draft through validation. Apply Work-study to every group. Build requester comments from distinct sorted pay period end dates across all groups, within 254 characters. Verify comments, Other reason and enabled Submit after validation.
4. Only the recognized combination-code service error (31001,94) permits one Submit retry after revalidating that same draft. Require Submitted and a pending approval receipt whose Run Cntl matches the draft ID. Reconcile any other uncertain outcome in UCPath. See [retry tests](../../tests/unit/workflows/salary-cost-transfer/retry.test.ts).

## Kronos Pay Rule

The [election rules](../../packages/workflows/src/definitions/kronos-pay-rule/election-logic.ts) change only the OT or CT segment of a recognized rule. Cash maps to OT and comp time to CT. For blank elections HX, CX, SV, SX and RP default to OT. RX, TX and K6 retain their prior election. Skip unknown unions on the blank path, unknown elections, NONE, unavailable rules, completed updates and unchanged targets.

**The [handler](../../packages/workflows/src/definitions/kronos-pay-rule/workflow.ts) has no dry-run gate before Save.** Verify the selected employee in People, commit the calendar date with Enter and read both date and rule code back from the grid. Wait for Save to become disabled after the click. Overlay disappearance alone cannot confirm the update.

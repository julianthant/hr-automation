# Onboarding Workflow

## What It Does

Onboarding handles multi-system onboarding work across CRM, UCPath, and I-9 creation. It authenticates, searches CRM for the record, extracts onboarding data, downloads PDFs, searches for the person in UCPath, creates I-9 work, and completes the transaction stage.

## Identity and duplicate checks

1. In the [handler](../../packages/workflows/src/definitions/onboarding/workflow.ts), capture the CRM record and download documents before UCPath person search. A different name or multiple candidate IDs for a rehire pause for identity review unless already approved. New hire stops when an existing person is found. A concurrent hire (`UC_CONC_HIRE`) needs a verified existing EID and skips I-9 entirely.
2. For a new hire, search I-9 by formatted SSN when usable or by name otherwise. Reuse the returned profile ID before considering [creation](../engineering/workspaces.md#page-state-and-confirmation). A dry run can fill and abandon the profile form and pass a placeholder to UCPath.
3. Search SS Smart HR by preferred display name and template. A [duplicate](../../packages/systems/src/ucpath/ss-smart-hr.ts) needs HIR or REH, Pending, Approved or Manually Processed status, and the same effective day. Handle direct detail redirects as well as grids. **The current probe logs exceptions and can continue to submission.** A warning leaves duplication unresolved. Check the original transaction before retrying.
4. On Person Match Found, continue only when every candidate is excluded by a hard identifier mismatch or an explicit operator decision in `notMatchEids`. An unreadable grid or unresolved person stops submission. The inactive-instance action screen requires the expected Hire option.

## Drafts and receipts

Both [dry-run plans](../../packages/workflows/src/definitions/onboarding/enter.ts) check Save and Submit is enabled without clicking it. The full hire leaves an unsubmitted draft. The concurrent hire handler cancels its draft.

A transaction number alone cannot establish approval. The handler records a number returned directly at submission as Pending. Otherwise it tries up to three receipt reads. Distinguish pending approval, accepted, refused and unverified outcomes. Check the receipt in UCPath before repeating any uncertain submission.

## Delegation Model

Onboarding does not currently delegate to another workflow. It is batch-capable because multiple onboarding records can be launched together and shown as a daemon batch.

## Queue Behavior

| Source | Queue row | Title | Footer/subtitle | Batch view | Actions |
|---|---|---|---|---|---|
| Dashboard input run or daemon loader/API | Normal row per onboarding record; multiple records can show as daemon batch. | Email/person/input subject. | Normal footer. | Member rows for each onboarding record. | Cancel/retry/delete per row; group retry/delete for grouped members. |

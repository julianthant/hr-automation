# I9 Lookup Workflow

## What It Does

I9 Lookup resolves who signed Section 2 of an employee's I-9 form. It wraps the I-9 Complete signer lookup as a first-class workflow so parent workflows can delegate the question without duplicating I-9 search logic.

This workflow is category `Search`. It has no dashboard input-run or upload-run start surface.

## Delegation Model

I9 Lookup is delegated-only. A parent workflow enqueues one person lookup with last name and first name; optional SSN can be included for disambiguation. I-9 Complete search is name-based, so this workflow must not be converted to UCPath EID input.

The workflow returns:

- `signerName` - the authorized representative who signed Section 2, or an empty string when there is no electronic signer.
- `i9Status` - `signed`, `unsigned`, `historical`, `not-found`, `unable-to-access`, or `error`.
- `profileId` - the I-9 profile id when the lookup reaches a profile summary.

## Queue Behavior

| Scenario | Queue row | Title | Footer/subtitle | Batch view | Actions |
|---|---|---|---|---|---|
| Delegated signer lookup | One person row, grouped as a delegated batch surface even when one row exists. | Person name. | Normal delegated child footer. | Appears in the Search/I9 Lookup workflow context. | Cancel/retry/delete one lookup row. |

The runtime policy sets `memberRow.titleSource: "person"` and `delegation.alwaysBatchDelegatedMembers: true`, matching the delegated utility grouping used by Person Lookup.

## Read-only boundaries

Use the parsed search row index and read the Section 2 signer from the [Summary audit trail](../../packages/systems/src/i9/signer.ts). Complete Section 1 and Complete Section 2 are unfinished actions. Preserve access errors separately from an unsigned or historical profile. Creation belongs to [onboarding](onboarding.md).

[I-9 Check](../../packages/workflows/src/definitions/i9-check/check.ts) verifies extracted people against UCPath and the roster. It can skip Search/Match without both names and an SSN or birth date. The fallback [hire-date selection](../../packages/workflows/src/definitions/i9-check/select-by-hire-date.ts) deduplicates by EID, uses start date then effective date, and requires one match within seven days. Missing hire dates with candidates or multiple matches require review. [Retry from original inputs](../engineering/workspaces.md#write-and-retry-boundaries).

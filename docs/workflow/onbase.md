# OnBase Import Workflow

## What It Does

OnBase Import files HR documents into OnBase (Hyland) — one page per person. It starts with OCR preview and operator approval, then runs per-person import rows for each approved record. First document type wired: Emergency Contact (`X_HR_Emergency Contact`).

## Delegation Model

```mermaid
flowchart TD
  A["OnBase Import request<br/>{ source: run modal,<br/>input: one or more PDFs }"]
  A --> B["OCR preview<br/>{ workflow: ocr,<br/>formType: onbase-emergency-contact }"]
  B --> C["OCR utilities<br/>{ person lookup when needed }"]
  C --> D["OCR approval"]
  D --> E["onbase import rows (operation-member)<br/>{ one per person/page }"]
  E --> F["authenticate -> prepare-import -> fill-keywords -> import"]
```

Multiple uploaded PDFs are merged into one combined PDF (each page = one person) before OCR. The operator uploads through the OnBase run modal → `/api/ocr/prepare?formType=onbase-emergency-contact&targetWorkflow=onbase`, which stamps an **operation coordinator** row in the OnBase panel and delegates one OCR prep under it. On approve, OCR fans out one `operation-member` row per approved record. The Employee Lookup keyset autofills every keyword except Document Name when the UCPath ID is entered — OCR's primary job is extracting the UCPath ID per page; all other field values are keyset-filled or used as fallback only.

## Queue Behavior

| Scenario | Queue row | Title | Footer/subtitle | Batch view | Actions |
|---|---|---|---|---|---|
| Before OCR approval | Operation coordinator row (display-only) with denormalized OCR status and "Open OCR review" link. | PDF filename. | OCR status label. | OCR prep delegation row is the review surface; switch to OCR panel to approve. | Discard/cancel via the delegated OCR row. |
| OCR utility lookup | Delegated Person Lookup rows. | Person/EID. | Normal child footer. | Utility rows appear while OCR processes. | Cancel/retry one utility child only. |
| After approval | Per-person import rows (`operation-member`). | Employee name. | Normal footer. | Member rows expand inline under the operation coordinator. | Cancel/retry/delete one import row. |

## Import checks

1. Check the authenticated page state. The login page shares the host. In the [import driver](../../packages/systems/src/onbase/navigate.ts), clear leftover Document Queue entries or stop. Attach only the requested PDF page and wait for its filename in the queue.
2. Open Employee Lookup as a modal and search by UCPath ID. Require selection to populate keywords. Only an explicit no-match permits OCR fallback. A timeout, swallowed selection or missing autofill requires a fresh attempt. See [keyset tests](../../tests/unit/systems/onbase/keyset-lookup.test.ts).
3. The [handler](../../packages/workflows/src/definitions/onbase/handler.ts) checks the exact autofilled ID and requires all eight keywords on either path. Check UCPath ID, first and last names, document name, department name and code, and vice chancellor name and code. Leave missing keyset values unresolved.
4. Dry runs still prepare the queue, attach the page and require an enabled Import button. They stop before clicking it. After a real click the handler rejects recognized error states but accepts both authenticated and unknown landings. This does not prove a unique import. Reconcile uncertain results before repeating.

# CRM Doc Download Workflow

## What It Does

CRM Doc Download retrieves documents from CRM for a person or document identifier. It is a utility workflow and can be launched from typed input or the daemon loader.

## Delegation Model

CRM Doc Download does not delegate to another workflow. Multiple inputs can group as a daemon batch, but each document download remains its own work item.

## Queue Behavior

| Source | Queue row | Title | Footer/subtitle | Stages | Cancel/retry |
|---|---|---|---|---|---|
| Input run or daemon loader | Normal utility row; multiple inputs can group as daemon batch. | Email, EID, or person name. | Normal footer. | CRM document download steps from workflow metadata. | Cancel/retry affects one download row; group retry/delete acts on visible members. |

## Document selection

Select the latest eligible linked onboarding record, excluding rescinded offers. Capture the viewer reference and document count on that record. The [iDocs downloader](../../packages/systems/src/crm/idocs-download.ts) uses authenticated requests. Its default layouts select documents 1 and 3 for counts of 9 or 11 and document 1 alone for counts of 1, 2 or 5. An unknown count requires a layout check.

Require a successful response and PDF content type or PDF signature. A login page can return HTTP 200. Sanitize filenames, reject an empty archive and check for existing output before retrying. An existing ZIP can cause a skip without a fresh download. See [layout and response tests](../../tests/unit/systems/crm/idocs-download.test.ts).

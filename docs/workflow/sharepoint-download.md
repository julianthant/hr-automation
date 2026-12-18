# SharePoint Download Workflow

## What It Does

SharePoint Download retrieves files or roster data from SharePoint. OCR can use it as a utility child when roster data is needed before matching and approval.

## Delegation Model

SharePoint Download does not delegate to another workflow. OCR can delegate roster download work to it, and that child remains scoped to the OCR preview run.

## Queue Behavior

| Source | Queue row | Title | Footer/subtitle | Batch view | Cancel/retry |
|---|---|---|---|---|---|
| Direct SharePoint download UI/API | Normal utility/in-process row. | Download label/filename/path. | Normal footer. | None unless grouped by caller. | Retry uses SharePoint special handler/spec id. |
| OCR roster download | Delegated utility child under OCR preview. | Roster/download label. | Normal child footer. | Appears as utility member under OCR preview. | Cancel/retry affects only the roster download child. |

## Download sequence

The [download handler](../../packages/workflows/src/definitions/sharepoint-download/download.ts) accepts a warm SharePoint session or follows Microsoft sign-in through ADFS and Duo. Verify the destination URL. Register download and context-close listeners **before** opening File in the Excel Online frame. Hover Create a Copy, then choose Download a Copy. If automation misses the menu, the same listener can capture a manual download until timeout. Closing the browser or reaching the deadline fails the attempt.

Save to a temporary file with a validated XLSX or CSV destination name. Sanitize XLSX content and check cancellation before publication. Retry by registered spec ID and keep an OCR child attached to its parent. See [workbook tests](../../tests/unit/workflows/sharepoint-download/sanitize-xlsx.test.ts).

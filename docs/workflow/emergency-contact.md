# Emergency Contact Workflow

## What It Does

Emergency Contact turns emergency-contact PDFs into UCPath emergency-contact updates. It starts with OCR preview and operator approval, then runs final emergency-contact daemon rows for each approved contact/person record.

## Delegation Model

```mermaid
flowchart TD
  A["Emergency Contact request<br/>{ source: modal,<br/>input: one or more PDFs }"]
  A --> B["OCR preview<br/>{ workflow: ocr,<br/>formType: emergency-contact }"]
  B --> C["OCR utilities<br/>{ person lookup when needed }"]
  C --> D["OCR approval"]
  D --> E["emergency-contact daemon rows<br/>{ final contact work }"]
  E --> F["navigation -> fill-form -> save"]
```

The workflow delegates preview and verification work to OCR before final contact rows exist. After approval, each approved contact/person becomes final `emergency-contact` work.

## Queue Behavior

| Scenario | Queue row | Title | Footer/subtitle | Batch view | Actions |
|---|---|---|---|---|---|
| One PDF before approval | OCR approval delegation row. | PDF name when available. | Emergency/default preview footer. | OCR preview/records for that PDF. | OCR cancel/discard/retry/approve actions. |
| Multiple PDFs before approval | Batch delegation row over single-file OCR preview rows. | Batch/default emergency contact title. | No raw parent run id in group footer. | One PDF preview member per uploaded file. | Retry/delete group members; cancel each PDF through member row. |
| OCR utility lookup | Delegated Person Lookup batch surface, even when there is only one lookup. | Person/EID. | Normal child footer. | Utility rows appear while OCR waits. | Cancel/retry one utility child only. |
| After approval | Final emergency-contact rows. | Employee/contact subject. | Normal footer. | Approved records become member rows. | Cancel/retry/delete one contact row; edit details where field editing is wired. |

## Duplicate and save handling

The [workflow](../../packages/workflows/src/definitions/emergency-contact/workflow.ts) skips an exact contact match. A fuzzy match can demote the existing contact before adding the new primary. Dry runs record the proposed demotion and skip demotion and Save. Only a recognized primary-contact conflict allows [save recovery](../../packages/systems/src/ucpath/personal-data.ts). Clear competing primaries or, if none could be demoted, clear the new primary flag. Retry Save once and verify the contact name persisted. Other dialog errors stop the run.

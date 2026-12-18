# Kronos Reports Workflow

## What It Does

Kronos Reports downloads Time Detail PDF reports from Old Kronos (UKG Workforce Central) for one or more employees. This is the legacy UKG system, distinct from the New Kronos used by the Separations workflow for timecard verification.

## Delegation Model

Kronos Reports does not delegate to another workflow. It is batch-capable when its runner launches multiple report targets.

## Queue Behavior

| Source | Queue row | Title | Footer/subtitle | Batch view | Actions |
|---|---|---|---|---|---|
| Workflow-specific runner; not currently in input-run or upload-run registries. | Normal/batch rows when launched by its own path. | Name/id subject. | Normal footer. | Member rows for each report target when batched. | Cancel/retry/delete per row if surfaced through normal task/tracker paths. |

## Report freshness and retry

The [source runner](../../packages/workflows/src/definitions/old-kronos-reports/workflow.ts) serializes report navigation with a mutex and allows two attempts. Each attempt needs a [fresh report row](../engineering/workspaces.md#page-state-and-confirmation). Check the expected PDF and validation result before relying on the tracker. The runner can record Done when the expected path is missing or when validation removes an empty report.

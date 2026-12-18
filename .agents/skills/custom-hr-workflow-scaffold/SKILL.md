---
name: custom-hr-workflow-scaffold
description: Design or wire a new HR workflow, delegated child or OCR form in the monorepo. Use for scaffolding schemas, registration, dashboard launch and queue behavior. Excludes operating existing runs.
---

# Scaffold a workflow

Start with the [workflow guide](../../../packages/workflows/AGENTS.md) and [delegation map](../../../docs/workflow/README.md). Identify the logical item, systems, caller, approvals, writes and retry behavior. For a design request, return the proposed wiring and tests without creating files or running jobs.

## Choose the entry points

Keep operator starts on the dashboard. Check [launch surfaces](../../../packages/domain/src/dashboard-run-surfaces.ts) separately from daemon capability. Oath Signature supports both input and upload.

| Case | Wiring and example |
| --- | --- |
| Typed input | Add the portable schema and parser in [contracts](../../../packages/contracts/src/inputs/) and expose the schema through [named exports](../../../packages/contracts/package.json). Register modes and options in [INPUT_RUN_REGISTRY](../../../packages/contracts/src/input-run-registry.ts) and labels in [dashboard presentation](../../../apps/dashboard/src/lib/input-run-presentation.ts). See [typed inputs](../../../docs/engineering/workspaces.md#typed-workflow-inputs). |
| Upload | Pair the [modal registry](../../../apps/dashboard/src/lib/run-modal-registry.ts) with [server routes](../../../apps/server/src/http/routes/) and [operations](../../../packages/operations/src/uploads.ts). Keep file handling and authorization on the server. |
| Delegated only | Follow [I-9 Lookup](../../../packages/workflows/src/definitions/i9-lookup/workflow.ts) for a child with a local schema and no start surface. Use `ctx.delegateTo` or `ctx.delegateToAll`. Never wait for work queued behind the same single worker. |
| OCR form | A form can reuse OCR. Bind its contract in [FORM_SPECS](../../../packages/workflows/src/forms/registry.ts). [Oath](../../../packages/workflows/src/forms/oath.ts) uses `approveTo` per eligible record and `approveDocumentTo` once with the actual child IDs. Preserve [approval and retry ownership](../../../docs/workflow/ocr.md#approval-and-retry-ownership). |

## Register and execute

1. Create a kebab-case folder under [definitions](../../../packages/workflows/src/definitions/). In `workflow.ts`, import `defineWorkflow` from [registration](../../../packages/workflows/src/registration.ts) via `../../registration.js`. Export the workflow by name from `index.ts`. Follow [Work Study](../../../packages/workflows/src/definitions/work-study/workflow.ts) for `WorkStudyInputSchema` from `@hr-automation/contracts/inputs/work-study`. Expose new cross-package entries through the [workspace manifest](../../../packages/workflows/package.json).
2. Declare a stable name, label, unique two-character lowercase alphanumeric code, schema, systems, steps and handler. Set `archetype`, `inputSubject` and `runtimePolicy` per [kernel types](../../../packages/runtime/src/kernel/types.ts). The kernel derives queue kind from `inputSubject`. Keep [row shape](../../../docs/engineering/workflow-vocabulary.md#the-row-archetypes) independent of `parentRunId`. Supply `getId`, `getName`, `operatorSubject` and labeled `detailFields`. Seed pending data via `initialData` or `operatorSubject`, publish updates with `ctx.updateData` and preserve run and trace identity.
3. Add daemon targets, including delegated ones, to [WORKFLOW_LOADERS](../../../packages/workflows/src/catalog.ts) with lazy imports. Keep in-process workflows out. Import dashboard definitions in [metadata](../../../packages/workflows/src/metadata.ts) separately. The [planner](../../../packages/operations/src/run-launch.ts) revalidates inputs and options. If needed, use `deriveItemId` to produce a stable, nonempty key from logical input. Keep [dispatch](../../../packages/operations/src/dispatch.ts), approvals and retries in operations. Follow the [runtime](../../../packages/runtime/AGENTS.md) through [enqueue](../../../packages/runtime/src/daemon/enqueue-dispatch.ts), [claims](../../../packages/runtime/src/daemon/queue.ts) and [cancellation](../../../packages/runtime/src/run-registry.ts).
4. Use `ctx.step` and `ctx.page` with [system drivers](../../../packages/systems/AGENTS.md). Pass `ctx.signal` through waits. Preserve `dryRun` through parsing, delegation and retries. Immediately before each write check cancellation, identity, authorization and the actual dry-run gate. Keep failed lookups distinct from empty results. Reconcile uncertain writes before retrying from original input. Follow [write boundaries](../../../docs/engineering/workspaces.md#write-and-retry-boundaries).

## Verify offline

Use invented inputs and fresh storage per [test guidance](../../../tests/AGENTS.md). For example, parse `EXAMPLE-A, EXAMPLE-A` for Separations with `dryRun` enabled. Expect one item retaining the flag and no dispatch during planning. Test invalid input, pending display, child failure, cancellation during a wait and skipped writes where applicable.

Choose the relevant examples from the root in PowerShell. Include the new workflow in [policy coverage](../../../tests/unit/architecture/runtime-policy-coverage.test.ts) and add its own behavior tests.

```powershell
npx.cmd vitest run --project unit tests/unit/architecture/queue-row-kind-coverage.test.ts tests/unit/architecture/runtime-policy-coverage.test.ts
npx.cmd vitest run --project unit tests/unit/dashboard/input-run-registry.test.ts tests/unit/dashboard/run-launch.test.ts
npx.cmd vitest run --project unit tests/unit/core/ctx-delegate-to-daemon.test.ts tests/unit/workflows/separations/dry-run.test.ts
```

Update the workflow page and delegation map. Report coverage and any unverified site behavior. Follow the [root verification cadence](../../../AGENTS.md#verification).

# Workflow definitions

Use [defineWorkflow](src/registration.ts) under [definitions](src/definitions/). Keep site interactions in systems, reusable orchestration in [shared](src/shared/) and concrete OCR form bindings in [forms](src/forms/).

## Registration and inputs

- Declare a stable name, code, label, schema, systems, steps and handler. Set `archetype`, `inputSubject` and `runtimePolicy`. Row shape, delegated scope (`parentRunId`) and subject kind are independent. Let the kernel derive the queue kind.
- Supply `getId`, `getName`, `operatorSubject` and labeled `detailFields`. Seed pending display data and publish updates through `ctx.updateData`. Keep the kernel's run and trace identifiers on every emitted row.
- Register daemon-capable workflows lazily in the [catalog](src/catalog.ts), including delegated-only ones. Keep in-process helpers out. Check [dashboard metadata](src/metadata.ts), [launch surfaces](../domain/src/dashboard-run-surfaces.ts) and [runtime policy coverage](../../tests/unit/architecture/runtime-policy-coverage.test.ts) separately.
- Put [typed dashboard inputs](../../docs/engineering/workspaces.md#typed-workflow-inputs) in contracts. The server must validate the actual input and options again before dispatch. Keep upload, approval, retry and launch authorization in operations. Do not add CLI start paths.

## Execution

- Use `ctx.step`, `ctx.page` and `ctx.delegateTo` or `ctx.delegateToAll`. Pass `ctx.signal` through waits and service calls. Check cancellation, current identity, authorization and dry-run state immediately before writes.
- Carry `dryRun` through parsing, delegation and retries. Check each workflow's actual side effects. For example, [separations](src/definitions/separations/workflow.ts) can fill Kuali fields before skipping the UCPath transaction and Kuali finalization. Test the [skipped writes](../../tests/unit/workflows/separations/dry-run.test.ts).
- Preserve [write and retry safeguards](../../docs/engineering/workspaces.md#write-and-retry-boundaries). Keep lookups read-only, respect approval pauses and reconcile an uncertain submission before retrying. Never reconstruct sensitive inputs from display rows.

Update the [workflow reference](../../docs/workflow/README.md) when behavior, delegation or cancellation scope changes.

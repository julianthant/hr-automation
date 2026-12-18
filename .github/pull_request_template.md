## Summary

<!-- 1-3 bullet points: what changed and why -->

## Type of change

- [ ] Bug fix
- [ ] New feature (existing workflow)
- [ ] New workflow
- [ ] Kernel / infrastructure change
- [ ] Selectors / system module update
- [ ] Dashboard / tracker change
- [ ] Docs / AGENTS.md update only

## New workflow checklist (if applicable)

- [ ] `defineWorkflow({ name, label, getName, getId, systems, steps, schema, detailFields, ... })` declared in `packages/workflows/src/definitions/<name>/workflow.ts`
- [ ] Workflow registered (auto via `defineWorkflow`)
- [ ] Worker registration added in `packages/workflows/src/catalog.ts` for daemon workflows
- [ ] Updated the workflow reference and index in `docs/workflow/`
- [ ] Verified actual dry-run effects and skipped writes with synthetic tests
- [ ] Per-system selectors (if new) co-located in `packages/systems/src/<system>/selectors.ts` with evidence in the adjacent `selectors.json`

## Verification

- [ ] `npm run typecheck && npm run typecheck:all` exit 0
- [ ] `npm test` passes (note new test count if any added)
- [ ] `npm run build:dashboard` succeeds (if frontend touched)
- [ ] Affected dry-runs exit 0
- [ ] Live run completed by reviewer (if Duo-gated workflow)

## Test plan

<!-- How a reviewer should verify the change -->

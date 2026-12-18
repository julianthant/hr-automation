---
name: custom-hr-selector-map
description: Find or map Playwright controls in HR system registries, maintain selector evidence and regenerate catalogs. Use for locator discovery, drift or site verification, excluding dashboard UI selectors.
---

# Map a system control

Run PowerShell from the repository root with [workspace dependencies](../../../AGENTS.md#windows-setup). Follow the [system guide](../../../packages/systems/AGENTS.md#selectors).

## Find the control offline

Search by intent. The [search tool](../../../tooling/selectors/search.ts) ranks generated catalogs across [nine systems](../../../packages/systems/src/) — `crm`, `i9`, `kuali`, `new-kronos`, `old-kronos`, `onbase`, `servicenow`, `sharepoint` and `ucpath`.

```powershell
npm.cmd run selector:search -- "comp rate"
```

Check the system, page, frame, accessible name and arguments at the returned source location. In [UCPath](../../../packages/systems/src/ucpath/selectors.ts), `jobData.compRateCodeInput` selects the code and `jobData.compensationRateInput` selects the amount. Use the matching export from [the systems package](../../../packages/systems/package.json), e.g. `@hr-automation/systems/ucpath/selectors`. For a lookup alone, return the system, qualified name, source and evidence status, then stop.

If no candidate fits, try a shorter label or tag and inspect that site's `selectors.ts` and `selectors.json` directly. A stale catalog can hide an existing function.

## Separate site inspection from offline work

Only use live inspection within the [authorized scope](../../../AGENTS.md#operating-boundaries). For new or changed locators follow the system guide's Playwright inspection procedure in an isolated session. Check uniqueness, visibility and readiness in the intended state and after refresh. For UCPath Classic, call `getContentFrame(page)` and reacquire the grid controls. Consult [page state and confirmation](../../../docs/engineering/workspaces.md#page-state-and-confirmation) for site differences.

Keep inspection read-only. Never force hidden actions, submit, or save private snapshots, profiles or credentials. Close only your session. If offline or missing access, report what still needs inspection. Never infer a live result from search, fixtures or generated Markdown.

## Maintain the registry when requested

1. Keep named locator functions in the owning `selectors.ts`. Prefer stable accessible names and scope fallbacks to observed variants. Use `safeClick` or `safeFill` from `@hr-automation/systems/common` where fallback matters. Keep inline locators out of drivers and workflows.
2. Pair each function with one [evidence record](../../../docs/engineering/workspaces.md#selector-evidence) in the adjacent JSON array. Use its exact `name` (e.g. `jobData.compRateCodeInput` without the system prefix), `summary`, string array `tags` and `verifiedDate` (`YYYY-MM-DD` or `null`). Preserve valid evidence for unchanged functions. Use `null` without direct evidence for the current locator. Group dates do not transfer.
3. After source or evidence edits run `npm.cmd run selectors:catalog`. The [generator](../../../tooling/selectors/catalog.ts) rewrites all nine `SELECTORS.md` files. Review source links and evidence changes, separate date-only churn and repeat the search. For a read-only audit, skip generation and use the drift test below.

```powershell
npx.cmd vitest run --project unit tests/unit/scripts/selectors/catalog.test.ts tests/unit/scripts/selectors/search-lib.test.ts tests/unit/systems/inline-selectors.test.ts tests/unit/architecture/inline-selectors-workflows.test.ts
```

Report offline checks and any live evidence separately. Follow the [verification cadence](../../../AGENTS.md#verification) for broader checks.

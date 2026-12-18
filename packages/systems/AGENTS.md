# System adapters

Expose site drivers through [named exports](package.json). Keep shared actions and identity checks in [common](src/common/). Callers own planning, cancellation policy, dry runs and write authorization.

## Selectors

1. From the root, run `npm.cmd run selector:search "<intent>"`. Reuse the existing registry entry when available.
2. Use `playwright-cli` to inspect new or changed locators on the live site within the authorized scope. Check the correct frame and state. Keep locators in the site's `selectors.ts` and use `safeClick` and `safeFill` where fallbacks matter. Do not add inline locators in drivers or workflows.
3. Pair each exported selector function with one qualified record in `selectors.json`. Follow the [evidence rules](../../docs/engineering/workspaces.md#selector-evidence). Keep `verifiedDate` null without per-function evidence. Record any unverified behavior.
4. Run `npm.cmd run selectors:catalog` and review the generated `SELECTORS.md` changes. The [catalog test](../../tests/unit/scripts/selectors/catalog.test.ts) checks drift across all nine registries. Only site inspection establishes live behavior.

## Login and page state

- Keep site targets and success checks in the adapters wired by the [login flows](src/auth/duo-login-flows.ts). Browser owns isolated sessions, SSO fields and the Duo queue. Propagate abort signals through login and waits. SharePoint keeps its download sign-in sequence in the workflow.
- Wait for observable readiness with a timeout. In UCPath Classic use `getContentFrame`, verify the control refreshed and resolve grid fields again after refresh. A missing spinner proves nothing.
- Check the page's own identity field with [assertDisplayedIdentity](src/common/identity.ts) before sensitive actions. Stop on missing, unreadable or mismatched identity. Require positive readback for success. Preserve the [site-specific write checks](../../docs/engineering/workspaces.md#write-and-retry-boundaries).

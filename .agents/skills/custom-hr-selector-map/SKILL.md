---
name: custom-hr-selector-map
description: Guided loop for finding, adding, and verifying Playwright selectors in hr-automation. Enforces the registry-first rule and catalog regeneration to pass the architecture guard test.
---

# Selector Map

Use this skill whenever you need to find or add a selector. It enforces the selector discipline from `AGENTS.md`.

## Step 1 — Search first

Always search before mapping:

```bash
npm run selector:search "<your intent>"
```

- **Hit found** → USE IT. Do not remap. Record the FQN (e.g. `ucpath.jobData.compRateCodeInput`) and proceed.
- **No hit** → continue to Step 2.

Check the site-specific guidance in `docs/engineering/workspaces.md` and the applicable workflow reference.

## Step 2 — Map the live page

Open a `playwright-cli` session. It runs **headless by default** — omit `--headed` for autonomous verification (no display, no permission prompt); add `--headed` only when you need to watch. Verifying selectors is pre-authorized — don't pause to ask.

```bash
playwright-cli -s=mysel open "<url>"   # headless; add --headed only to watch
playwright-cli -s=mysel snapshot       # accessibility tree with ref IDs
playwright-cli -s=mysel fill e34 "test"
playwright-cli -s=mysel click e40
playwright-cli -s=mysel screenshot
```

For auth-gated pages (UCPath/CRM/Kuali/…), run `npm run sel:browser -- <login-url>` — it opens a headless session named `sel` with the `duo-autopilot/` extension loaded, which answers the Duo MFA ceremony itself (you still fill the SSO username/password from `.env`). Storage-state reuse is the fallback. Follow `packages/systems/AGENTS.md` and stay within the authorized scope.

Notes:
- Refs: `e40` = main page, `f2e1` = element inside iframe #2.
- For UCPath: all content lives inside `#main_target_win0`. Use `getContentFrame(page)` — never query the outer page directly.
- For hidden-but-present elements: use `eval` with JS `.click()` instead of `click`.
- Dismiss the HR Tasks sidebar overlay before interacting with transaction forms.

Identify the best primary locator. Then build fallback chain (`.or()`, up to 6-deep) for any ID that mutates (PeopleSoft grid indices, tab-switch refreshes).

## Step 3 — Record the locator and evidence

Keep the locator in `packages/systems/src/<system>/selectors.ts`. Return a Locator or FrameLocator. Pair the qualified name with a summary, tags and `verifiedDate` in the adjacent `selectors.json`. Use null without per-function evidence. Follow [selector evidence](../../../docs/engineering/workspaces.md#selector-evidence).

## Step 4 — Regenerate and check

From the repository root run `npm.cmd run selectors:catalog`. Review the generated `SELECTORS.md` changes and repeat the intent search. Run the catalog, search and inline-selector checks.

```powershell
npx.cmd vitest run --project unit tests/unit/scripts/selectors/catalog.test.ts tests/unit/scripts/selectors/search-lib.test.ts tests/unit/systems/inline-selectors.test.ts tests/unit/architecture/inline-selectors-workflows.test.ts
```

Record a durable page-state rule in the maintained reference and cover reproducible failures with focused tests. Report any unverified behavior.

# HR Automation Codebase Conventions

This document is the source of truth for naming, ownership, and review rules.
Root and local `AGENTS.md` guides link here and cover only their scope. For what counts as maintained docs versus ephemeral agent output, see `docs/README.md`.

## Change limits

Run `npm run check:architecture` for local edits or `npm run check:architecture -- --staged` for the exact Git index. An optional commit argument compares the working tree to that revision. The pre-commit hook checks staged files against HEAD. The [source-policy test](../../tests/unit/architecture/source-policy.test.ts) checks the full change since the adoption commit, including untracked source files. Fetch full history for that test.

| Code | Target lines | Maximum lines |
| --- | ---: | ---: |
| React view | 200 | 350 |
| Hook | 100 | 200 |
| Route | 150 | 250 |
| Service | 250 | 400 |
| Workflow | 300 | 500 |
| Utility | 150 | 250 |
| Test file | 300 | 600 |
| Other module | 250 | 500 |
| Function | 30 | 60 |

Targets guide review. The maximum blocks a new violation. A file or named function already over its limit can shrink or stay level. Physical line spans include blank lines inside a body. Test suite containers are exempt from the function budget. Generated paths, system selector catalogs and the demo dataset are exempt from file length. Keep executable helpers short even in those files. See [budget matching](../../scripts/architecture/limits.ts).

- Write self-explanatory code. Put rationale, selector verification and operating constraints in the appropriate documentation or a focused test. Do not add code comments, including suppression directives. The checker parses JS and TS, including JSX, and scans styles, HTML, shell, PowerShell and C# sources. Comments and application effects in changed files fail even when the same text existed in the comparison revision. The [change checker](../../scripts/architecture/changes.ts) carries size budgets across reviewed system, workflow, dashboard, entry point and tooling moves only when the original is deleted in the same comparison. A compiler directive or marker used by tooling must have a working replacement before removal.
- Do not add application-owned `useEffect` calls, imports, aliases or exports. This applies to local UI wrappers and demos too. Installed component library internals remain library-owned. Use derived values, actions, keys and stable subscriptions to external stores. Preserve subscription cleanup and cancellation when migrating old calls. A different effect hook is not a shortcut.
- The dashboard must keep Node built-ins, Playwright, SQLite and the native keyring on the server. Use type-only imports for shared types. Keep runtime dependencies browser-safe.
- The [dashboard project](../../apps/dashboard/tsconfig.json) enables `noUncheckedIndexedAccess`. Check the actual entry before acting on an index. Keep a missing result distinct from zero, an empty string or a confirmed empty list. Carry related data such as record IDs and display ordinals together.
- Do not commit focused tests. Vitest rejects `.only` even during local runs.
- Keep reusable visual decisions in the [frontend map](frontend-map.md). Update the map when a new component family changes ownership, interaction or layout.

## Staged safeguards

The root `prepare` script sets `core.hooksPath` to `.githooks` during `npm.cmd ci`. Confirm with `git config --get core.hooksPath`. The [pre-commit hook](../../.githooks/pre-commit) runs `node scripts/check-staged-private-data.mjs` and then `npm.cmd run check:architecture -- --staged` via its Node entry point. Either failure stops the commit. Review the index, remove flagged material and stage the correction.

- The [data guard](../../scripts/check-staged-private-data.mjs) checks staged destinations including forced additions and renames. Keep the entire `duo-autopilot/` tree protected. Private settings, operator directories, documents, screenshots, dependencies, build outputs, archives, binaries, media and bytecode stay local. The only path exceptions are the root `.env.example`, `data/documents/make-e2e-roster.mjs`, `data/rosters/.gitkeep`, the two tracked README files under `generated/` and PNG or JPEG images under `docs/showcase/`. These exceptions still get content checks.
- Added lines are checked for UCSD addresses, SSN patterns, secret formats, quoted credentials and matches against email addresses and eight-digit values in local `data/` and `.tracker/` JSON, JSONL, CSV and text files. Diagnostics give paths and categories. Keep matched values out of reports. The guard treats a rename as a new destination. It does not inspect unstaged edits for new secrets or prevent writing a file.
- Run `node scripts/check-staged-private-data.mjs --self-test` for a quick rule check and `npx.cmd vitest run --project unit tests/unit/scripts/check-staged-private-data.test.ts` for [synthetic Git cases](../../tests/unit/scripts/check-staged-private-data.test.ts). The [test workflow](../../.github/workflows/test.yml) runs those fixtures through `npm test`. CI has no developer index or local comparison data.

For structural changes, select the relevant [convention](../../tests/unit/architecture/code-conventions.test.ts) and [workflow boundary](../../tests/unit/architecture/workflow-boundaries.test.ts) tests. Check [system locators](../../tests/unit/systems/inline-selectors.test.ts) and [catalog drift](../../tests/unit/scripts/selectors/catalog.test.ts) separately from `test:architecture`. Both run in `npm test`. Report the failing test, rule, file and line with the smallest correction. Use the [frontend map](frontend-map.md#design-decisions) for visual review and the [root checkpoint](../../AGENTS.md#verification) for both type projects.

## Module Ownership

- `packages/runtime/` owns the workflow kernel, run modes, queue and claim transitions, scheduling and generic worker control. Use [public runtime entries](workspaces.md#workflow-runtime). Keep concrete browser and workflow services behind the session and loader interfaces.
- `apps/worker/` owns daemon startup. `packages/workflows/` binds the catalog, setup and concrete session. `packages/operations/` binds operator actions, workflow-specific retry, approvals, uploads and run planning.
- `packages/systems/src/`: browser drivers for external systems. Playwright selectors and navigation helpers belong here, not in workflows.
- `packages/workflows/src/definitions/`: orchestration only. Workflow folders own workflow-local schemas, step composition, CLI adapter, and workflow-specific business decisions.
- `packages/domain/` owns portable tracker, queue and presentation rules. `packages/contracts/` owns shared transport types, [typed launch inputs](workspaces.md#typed-workflow-inputs) and validation.
- `packages/browser/` owns Playwright sessions, screenshots, page capture and common SSO and Duo helpers. Keep target-specific login with the system drivers. Use the [system login bindings](workspaces.md#system-adapters).
- `packages/services/` owns [operational services](workspaces.md#browser-sessions-and-operational-services), including OCR, address lookup, roster loading, matching orchestration and workbooks. Keep pure scoring and verification in domain, shared OCR types and review schemas in contracts and OS credential access in platform.
- Supply concrete OCR specs from `packages/workflows/src/forms/`. Keep workflow continuation, retry and approval policy at the caller.
- `packages/tracker/` owns tracker JSONL, sessions, SQLite, files, dashboard queries, preferences and maintenance. Import [named workspace exports](workspaces.md#tracker-storage).
- `packages/tracker/` stores editor design files, the optional Data Bank and presentation overrides. Operations binds those files to the workflow registry.
- `apps/server/src/` owns dashboard composition, the HTTP listener, access policy, Hono routes and SSE delivery. Inject tracker and control operations at the listener.
- `apps/dashboard/src/`: React operator UI. It renders backend metadata and should not re-invent workflow business rules.
- `tests/unit/` covers pure logic, architecture boundaries and regression-prone helpers across applications, packages and tooling.

If code is used by two workflows, or one workflow plus tracker/dashboard/core/OCR, promote it out of `packages/workflows/src/definitions/<workflow>/`.

## Naming

### Paths and directories

- Outside `apps/dashboard/src/`, all directories and `.ts` files use **kebab-case** only (e.g. `person-org-summary.ts`, `task-control.ts`). `.tsx` lives under `apps/dashboard/src/` only.
- **Tests** mirror those paths: `tests/unit/<mirrored-path>.test.ts` (see `tests/AGENTS.md`).

### Dashboard (`apps/dashboard/src/`) file names

The SPA follows typical React patterns; file names may be:

| Pattern | Example | Use for |
|--------|---------|--------|
| **PascalCase** + `.tsx` | `QueuePanel.tsx` | Components that render JSX |
| **`use` + PascalCase** + `.ts` / `.tsx` | `useEntries.ts`, `useBatchQueueContext.tsx` | Hooks (no JSX or rare JSX — prefer `.ts` when no JSX) |
| **kebab-case** + `.ts` / `.tsx` | `batch-queue-view.tsx`, `entry-display.ts`, `workflows-context.tsx` | Multi-export modules, small views, context providers, pure helpers co-located with UI |

Exception: **`apps/dashboard/src/lib/utils.ts`** is the Tailwind/shadcn-style **`cn()`** home and may hold one or two tiny cross-cutting browser helpers (e.g. `dateLocal`) that are not worth splitting. Do not turn it into a junk drawer; domain logic stays in `packages/domain/` or feature modules.

### File stems by role (kernel, tracker, workflows)

Use consistent stems so imports hint at responsibility:

| Stem / pattern | Typical location | Contents |
|----------------|------------------|----------|
| `schema.ts` | workflow folder | Zod `*Schema` + inferred input types |
| `workflow.ts` | workflow folder | `defineWorkflow(...)` export |
| `config.ts` | workflow folder | workflow-local constants / env re-exports |
| `index.ts` | workflow folder | public exports for composition |
| `orchestrator.ts`, `prepare.ts`, `approve.ts` | workflow or `tracker/.../ocr/` | multi-step coordinators or HTTP-backed phases |
| `routes/*.ts` | `apps/server/src/http/` | HTTP handlers and Hono route registration |
| `selectors.ts` | `packages/systems/src/<sys>/` | Playwright selector registry |
| `navigate.ts`, `extract.ts`, `transaction.ts` | `packages/systems/src/<sys>/` | grouped driver verbs (existing convention) |
| `types.ts` | anywhere | shared interfaces for that folder |
| `build*Handler` factories | `apps/server/src/http/`, `packages/workflows/src/definitions/*/handler.ts` | **return** route handlers or `() => Response` closures (see Functions below) |

Avoid new catch-all names such as `helpers.ts` or `misc.ts`. Prefer a **verb or domain noun** in kebab-case (`delegation-row-helpers.ts`, `tracker-terminal-display.ts`).

### Types, classes, and schemas

- Types, interfaces, and classes use **PascalCase**.
- Zod schemas end with **`Schema`**; the inferred type is usually the same name without `Schema` (e.g. `export type Foo = z.infer<typeof FooSchema>`).
- Workflow ids are stable **kebab-case** strings and should not encode delegation. Use task role metadata for `root`, `delegator`, `child`, `utility`, or `approval`.

### Functions and methods

- Functions use **action-oriented** names:
  - `parseX` converts text into structured parts and may throw on invalid syntax.
  - `normalizeX` returns a comparison/storage-safe value.
  - `displayX` or `formatX` returns operator-facing text.
  - `deriveX` computes a deterministic value from input.
  - `resolveX` chooses the best value from multiple possible sources.
  - `buildX` constructs a plain object or plan without side effects.
  - **`buildXHandler`** returns a dashboard/HTTP handler closure (see below); **`createX`** constructs other stateful objects (servers, stores, long-lived clients).
  - `readX`, `writeX`, `listX`, and `findX` perform persistence or lookup.
  - `isX`, `hasX`, `canX`, and `shouldX` return booleans.
  - `ensureX` performs a side effect to make a condition true or throws.
  - `assertX` validates an invariant and throws if false.
  - `runX` executes a workflow or top-level process (CLI entrypoints, orchestrators).
- **HTTP / dashboard handlers:** prefer **`buildOcrPrepareHandler`**, **`buildDeleteEntryHandler`**, etc. Inner functions that map directly to a single verb+noun may use **`handleUpload`**, **`handleManifest`** when the name is specific (not `handleRequest`).
- Avoid vague names such as `processData`, `doWork`, or `helper` unless the scope is tiny and local.

### Enforcement

- **Default exports**, **`console.*`** in server workflows, and **workflow import boundaries** are checked in `tests/unit/architecture/`.
- **Kebab-case paths** outside `apps/dashboard/src/` (and dashboard’s React/hook patterns above) are checked in `tests/unit/architecture/code-conventions.test.ts`.

## Exports And Imports

- Prefer named exports. Do not add default exports in application, package or tooling code. Dashboard React entrypoints are the only current exception.
- Include `.js` extensions in TypeScript ESM imports.
- Do not import internal files across workflow folders. Import workflow entrypoints only when composing workflows intentionally.
- Avoid broad barrels for domain modules unless they preserve a stable public surface.

## Logging And Notifications

- Use `log.step/success/warn/error/waiting/debug` in production modules. Reserve `console.log` for explicit CLI and script output.
- Structured logs must keep a readable `message` and add fields such as `category`, `occasion`, `subject`, `system`, `step`, `attempt`, `childWorkflow`, or `durationMs` when useful.
- Operator-facing notifications must use `data.__subject` or the shared operator subject resolver first. Run ids and session ids are debug details, not primary text.

## Playwright And Selectors

- System selectors live in `packages/systems/src/<system>/selectors.ts` with [evidence in selectors.json](workspaces.md#selector-evidence). Regenerate `SELECTORS.md` with `npm run selectors:catalog`.
- Do not inline `page.locator(...)` in system/workflow files in new code. Existing exceptions are tracked by the inline-selector guard.
- Use `safeClick` and `safeFill` for selector registry calls where fallback behavior matters.
- UCPath PeopleSoft iframe work should use shared UCPath navigation helpers.

## Workflow Rules

- New workflows use `defineWorkflow`.
- Every workflow declares `operatorSubject`, `detailFields`, `getName`, and `getId`.
- Every workflow seeds pending-row display data through `initialData` or `operatorSubject`.
- Shared fixes belong in `packages/runtime`, `packages/domain`, `packages/systems/src`, `packages/services`, or `packages/browser` before workflow-local helpers.
- Before adding a workflow-local helper, ask: "Would another workflow need this when it grows?" If yes, promote it now.

## Errors And Cancellation

- Throw typed/domain errors where callers branch on behavior; otherwise throw normal `Error` with actionable messages.
- Use `classifyError`/`errorMessage` at boundaries that render errors to logs or tracker rows.
- Do not swallow errors unless the action is explicitly best-effort; log best-effort failures and document the decision in the owning guide.
- Check cancellation at step boundaries, inside long waits, and before irreversible submit/save actions once the shared cancellation API exists.

## Tests

- Use **vitest** (`import { describe, it, expect } from "vitest"`). The test runner is `vitest` (not `node:test`).
- Group unit tests by owning feature.
- Shared primitives need focused tests before migration.
- Architecture conventions that can be checked statically should have tests in `tests/unit/architecture/`.
- Every bug fix gets a regression test unless the behavior requires live Duo/browser/PII; document that exception in the commit or plan.

The default projects isolate test files in separate forks. Only the serial project runs daemon contention and timing-sensitive cases. Keep file selection on each project because inherited include arrays concatenate. The live configuration stays separate. The [coverage inventory](../../docs/rebuild/guard-inventory.json) pins the rebuild exclusions independently of the Vitest configuration. Preserve the recorded hashes when updating the guards.

Run `npm run lint:tests` and `npm run lint:legacy-tests-ratchet`. CI requires zero errors and warnings across `tests/`. The ratchet separately compares diagnostic identity, columns and a hash of the source line with the frozen baseline. Keep the historical records intact. Keep type-negative cases on the public signature with `expectTypeOf` and exercise runtime rejection independently. The scripts that seed synthetic fixtures write their CLI results to the console. They do not require a lint directive.

## Node 26 Conventions

Floor: Node 26.0.0 (pinned via `engines` + `.nvmrc`). Prefer the Node 26 primitives below over older equivalents in new code. Do **not** codemod existing working code for aesthetic reasons — adopt these as files are touched.

| Use this | Instead of | When |
|---|---|---|
| `Promise.withResolvers()` | `let resolve, reject; const p = new Promise((r, j) => { resolve = r; reject = j; })` | Building deferred promises (event handlers, lazy gates) |
| `Array.fromAsync(asyncIter)` | `const out = []; for await (const x of iter) out.push(x); return out;` | Materializing an async iterable |
| Iterator helpers (`.map/.filter/.take/.drop/.flatMap`) | `[...iter].map(...)` / `Array.from(iter).filter(...)` | Streaming transforms where you don't need the full array materialized |
| `AbortSignal.timeout(ms)` | `const c = new AbortController(); setTimeout(() => c.abort(), ms);` | Fetch / cancellation timeouts |
| `AbortSignal.any([a, b])` | Manual `addEventListener("abort", ...)` chaining | Composing multiple signals |
| `node:timers/promises` `setTimeout(ms, value, { signal })` | Hand-rolled abortable sleep | Sleep that should reject on abort |
| `import.meta.dirname` | `fileURLToPath(import.meta.url)` + `dirname()` | `__dirname` equivalent in ESM |
| `styleText("red", s)` from `node:util` | `chalk.red(s)` / `pc.red(s)` | Colored CLI output |
| `node:sqlite` (via `@hr-automation/platform/sqlite`) | `better-sqlite3` | Any SQLite — project default |
| `Object.groupBy(iter, fn)` | Reduce-into-accumulator | Bucketing items by key |
| `node:util.parseArgs` | `commander` (for **new internal scripts only**) | Tiny scripts in `tooling/` that don't need commander's subcommand tree |

**Type-stripping note:** The codebase uses `tsx` for runtime TS execution. Native `node --strip-types` is intentionally NOT used because the codebase imports relative paths with `.js` extensions and Node 26's strip-types mode does not rewrite `.js` → `.ts`. Migrating to native execution would require rewriting every relative import — rejected for a marginal cold-start win. If `tsx` ever drops support, revisit then.

### Sandboxing (optional)

Node 26's permission model can sandbox daemon processes so a Playwright bug or rogue selector cannot write outside expected paths. Disabled by default — the threat model for an internal HR tool running on operator machines doesn't justify the operational cost (every new write path becomes an allowlist edit).

To enable for a specific deployment, launch daemons with:

```bash
node --permission \
  --allow-fs-read=* \
  --allow-fs-write="$PWD/.tracker" \
  --allow-fs-write="$PWD/.tracker/screenshots" \
  --allow-fs-write=/tmp \
  --allow-child-process \
  ./node_modules/.bin/tsx --env-file=.env apps/worker/src/main.ts <workflow>
```

Required flags:
- `--allow-fs-read=*` — Playwright reads from many paths (Chromium binaries, user-data-dir, system fonts).
- `--allow-fs-write=<tracker dir>` — JSONL emissions, SQLite state DB, screenshot uploads.
- `--allow-fs-write=<screenshots dir>` — debug screenshots written by `Stepper.step` on failure (`.tracker/screenshots` by default).
- `--allow-fs-write=/tmp` — Playwright + Chromium temp files.
- `--allow-child-process` — Playwright spawns Chromium.

Network access does not need a flag (allowed by default in the permission model).

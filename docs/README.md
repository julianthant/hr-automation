# Documentation

- [Start, monitor, retry and cancel dashboard work](guides/dashboard-operations.md)
- [Audit CRM offers and look up UCPath employee IDs](guides/roster-checks.md)
- [Agent instructions](../AGENTS.md)
- [Application and package boundaries](engineering/workspaces.md)
- [Frontend component and design map](engineering/frontend-map.md)
- [Architecture and code limits](engineering/codebase-conventions.md)
- [Repository migration plan and skills review](engineering/repository-plan.md)

Use this file to decide **what counts as maintained codebase documentation** versus **session artifacts or frozen snapshots**. For code/doc review and drift checks, weigh only the **canonical** tier against current workspace code unless a change deliberately targets another tier.

## Where guidance belongs

Use the root [AGENTS.md](../AGENTS.md) for commands, common checks and boundaries. Use the existing local guides for subtree rules. Engineering details, design decisions and troubleshooting belong in maintained documentation. The [migration plan](engineering/repository-plan.md) describes the transition from older guides.

## Git and `.gitignore`

- **`docs/superpowers/`** — **not** ignored. Whatever you commit stays on normal git paths (`git add` works without `-f`). Untracked files here still appear in `git status`; drop or commit them on purpose.
- **`docs/gemini/`** — ignored (optional ad hoc LLM output — prefer Superpowers paths or `handoffs/` for continuity).
- **`.superpowers/`** — ignored (brainstorm mockups).

## Folder map

| Path | Kind |
|------|------|
| `docs/guides/` | Canonical operator instructions for real work and private outputs |
| `docs/engineering/` | Canonical — conventions + long-form architecture + module reference |
| `docs/workflow/` | Canonical — workflow behavior, row shapes, delegation, and cancel/retry scopes |
| `docs/rebuild/` | Frozen rebuild architecture and governance baseline (maintained rebuild docs live in the hr-relay repo) |
| `docs/superpowers/` | Specs, plans, sketches, **session handoffs** (`handoffs/`) — tool/session output — ephemeral |
| `.superpowers/` | Brainstorm mockups — gitignored — ephemeral |

## Canonical (maintained — include in documentation review)

These should stay accurate relative to the code and are fair game for stale-doc findings:

| Location | Role |
|----------|------|
| [Dashboard operations](guides/dashboard-operations.md) | Local commands, launch checks, identity review, retries and cancellation |
| [Roster checks](guides/roster-checks.md) | ACT CRM offer audit, Process EID results and requested file updates |
| `docs/engineering/codebase-conventions.md` | Naming, ownership, review rules for shared code |
| `docs/engineering/architecture-deep-dive.md` | Long-form architecture walkthrough |
| [Dashboard API](engineering/dashboard-api-reference.md) | Endpoints, data types, history and workflow metadata |
| [Frontend map](engineering/frontend-map.md) | Dashboard components, state ownership, design decisions and visual checks |
| `docs/engineering/tracker-reference.md` | Tracker module internals: file-by-file, JSONL format, cleanup, withTrackedWorkflow |
| `docs/engineering/core-internals.md` | Kernel internals: kernel/, daemon/, task-store/ file-by-file |
| `docs/engineering/daemon-teardown-state-machine.md` | Map of the daemon claim/force-stop/reassign/stop-all transitions (states × intents × where each lives), the recurring-bug gap analysis, and the proposed explicit-transition-table refactor (planned, not yet executed) |
| `docs/engineering/workflow-patterns.md` | Daemon-mode conversion template, edit-data opt-in recipe |
| `docs/engineering/hands-off-duo-webauthn.md` | Hands-off Duo via CDP WebAuthn: enrollment, two-phase factor selection, the six Duo flows, testing, and failure modes |
| `docs/engineering/notes-and-logging-vocabulary.md` | Canonical vocabulary for everything the app records while it works: log fields, record names, and observer-facing terms |
| `docs/engineering/structured-log-events.md` | Closed set of stable event names stamped on run-scope log lines for the dashboard and delegation test harness |
| `docs/engineering/workflow-vocabulary.md` | Canonical terms for workflow rows, delegation variants, and the queue-surface model; lists legacy vocab to retire |
| `docs/workflow/README.md` | Workflow delegation index: row units, global actions, cancellation rules, workflow inventory |
| `docs/workflow/*.md` | Per-workflow behavior, delegation, row shape, and cancel/retry scope notes |
| `docs/rebuild/00-charter.md`–`docs/rebuild/13-frontend-backend-integration.md` | Frozen rebuild design baseline; maintained rebuild docs live in the hr-relay repo |
| `AGENTS.md` | Repo setup, commands, architecture and testing |
| [Local AGENTS.md guides](engineering/repository-plan.md#2-replace-the-instruction-tree-and-retire-lessons) | Dashboard, runtime, systems, tracker, workflows and tests |
| `CLAUDE.md` | Pointer to the root guide |
| `packages/systems/src/<system>/SELECTORS.md` | Auto-generated selector catalog (regenerated from `selectors.ts` and `selectors.json`) |

## Session handoffs (exclude from default documentation review)

| Location | Role |
|----------|------|
| `docs/superpowers/handoffs/` | `/handoff` briefs, paste-ready resume notes, review-fix summaries, other continuity markdown |

## Other Superpowers tool output (exclude from default documentation review)

| Location | Role |
|----------|------|
| `docs/superpowers/plans/`, `specs/`, `sessions/`, `sketches/`, … | Plans and design artifacts (committed paths are tracked; extra local-only files still appear in `git status` until you commit or delete them) |
| `.superpowers/` | Superpowers brainstorm mockups (**gitignored**) |

Cross-links from maintained docs into `docs/superpowers/specs/…` are **historical pointers**; the spec may describe why something was built, not necessarily the live behavior.

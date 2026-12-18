# Dashboard API Reference

This reference covers dashboard endpoints, stored data and workflow metadata. Use the [frontend map](frontend-map.md) for active surfaces, the editor, synthetic pages and reusable design decisions.

## Request contract (2026-07-17)

Every JSON mutation body parses through a route-specific Zod schema
(`apps/server/src/http/request-schemas.ts`). A malformed request gets a
`400` whose `error` names each offending field (`"workflow: required; date:
must be YYYY-MM-DD"`); requests are never coerced — an object where a string
belongs is rejected instead of stringifying to `"[object Object]"`, missing
required fields never blank-default, and a present-but-unknown enum value is a
400 (defaults apply only when the field is absent).

SSE (`/events/hub`) snapshot topics (`entries`, `sessions`) send a full payload
on subscribe and then ONLY when the payload changes; a `:ka` comment ping fires
every 30s, and a client that stops reading is disconnected once 512 messages
buffer (EventSource auto-reconnects into a fresh first-tick payload).

## Endpoints

| Endpoint | Method | Returns | Frontend Consumer |
|----------|--------|---------|-------------------|
| `/api/workflows` | GET | `string[]` — workflow names with JSONL data | The live rail receives workflows from the entries stream |
| `/api/workflow-definitions` | GET | `WorkflowMetadata[]` — registry payload (label, steps, detailFields, getName/getId hints) | `WorkflowsProvider` / `useWorkflow(name)` |
| `/api/dates?workflow=X` | GET | `string[]` — dates (desc) with entries | DayPicker uses local calendar dates |
| `/api/entries?workflow=X` | GET | `TrackerEntry[]` — all entries for today (or date) | Debug / non-SSE consumers; live queue uses hub topic `entries` via `useEntries` |
| `/api/logs?workflow=X&id=Y&runId=Z` | GET | `LogEntry[]` — logs for an entry/run | Debug / non-SSE consumers; `useLogs` uses hub topic `logs` (`useSseHistoryStream`) |
| `/api/runs?workflow=X&id=Y[&date=D]` | GET | `RunInfo[]` — `{runId, status, timestamp}` per run | `useRunsForMergedEntry` |
| `/api/screenshots?workflow=X&itemId=Y` | GET | `ScreenshotListEntry[]` matching `<workflow>-<itemId>-` prefix | `ScreenshotsPanel` grid |
| `/screenshots/<filename>` | GET | PNG bytes, path-traversal guarded via `resolveScreenshotPath` | `ScreenshotsPanel` / `ScreenshotCard` `<img>` |
| `/api/search?q=Q[&days=N]` | GET | `SearchResultRow[]` — cross-workflow tracker entry hits | `SearchBar` / `SearchResults` |
| `/api/preflight` | GET | `{checks: [{name, passed, detail}], cleanedFiles?: number}` | `prepareDashboard` after registry validation |
| `/api/rosters` | GET | `RosterListing[]` — xlsx files in `.tracker/rosters/` + `.tracker/sharepoint/`, newest first | `RunModal` (emergency-contact prep) |
| `/api/ocr/prepare` | POST (multipart) | `{ok, sessionId, pdfPath}` — fires `runWorkflow(ocrWorkflow)` in the dashboard process | `RunModal` (OCR prep upload) |
| `/api/ocr/approve-batch` | POST | Body: `{sessionId, records[]}`. Expands to N kernel queue items via `enqueueFromHttp` for the downstream form-type daemon. Marks the OCR parent row `done` step `approved`. | `OcrReviewPane` Approve button |
| `/api/ocr/discard-prepare` | POST | Body: `{sessionId, reason?}`. Emits `failed` step `discarded`; best-effort unlinks the PDF. | `OcrReviewPane` Discard button |
| `/api/ocr/reocr-whole-pdf` | POST | Body: `{sessionId}`. Re-runs OCR for every page (clears prior failed pages). | `OcrReviewPane` Re-OCR whole PDF dialog |
| `/api/ocr/retry-page` | POST | Body: `{sessionId, pageNumber}`. Retries one OCR page in isolation. | `FailedPageCard` Retry button |
| `/api/ocr/force-research` | POST | Body: `{sessionId, records[]}`. Re-dispatches Person Lookup for a subset of records flagged for forced research. | `OcrReviewPane` Force Research action |
| `/api/sharepoint-download/list` | GET | `SharePointDownloadListItem[]` — one row per registered spreadsheet (`{id, label, description?, envVar, configured}`) | `SharePointDownloadButton` |
| `/api/sharepoint-download/run` | POST | Body: `{ id }`. Response: `{ok, id, label, path, filename}` or `{ok:false, error}` — launches headed SharePoint download via `buildSharePointRosterDownloadHandler`, saves to `.tracker/sharepoint/` | `SharePointDownloadButton` |
| `/api/enqueue` | POST | Body: `{workflow, input}`. Validates input against the workflow schema and inserts a task row into the SQLite task store; auto-spawns a daemon if none is alive. Returns `{ok, runId}`. | Dashboard typed runs use the [launch routes](../../apps/server/src/http/routes/run-launch.ts) |
| `/api/retry` | POST | Body: `{workflow, id, runId?, date?, parentRunId?}`. Re-enqueues using the entry's persisted `input` field. | `useWorkflowActionDispatcher` transport. [Rerun controls](frontend-map.md#launch-and-review) use source, plan and start |
| `/api/retry-bulk` | POST | Body: `{workflow, ids?[], items?:[{workflowId?, id, runId?, date?}], date?, parentRunId?, source?, scope?}`. Operation footer sends `source:"operation-view"` + `scope:"visible-view"` with resolved visible targets; legacy callers default to queue-panel/group. | `RetryAllButton` and `OperationFooterActions` |
| `/api/cancel-active-bulk` | POST | Body: `{workflow, items:[{id, status, runId?}]}` — `status` must be `pending` or `running`; bulk cancel queued + cooperative cancel running. | `StopAllButton` |
| `/api/delete-bulk` | POST | Body: `{workflow, date, ids?[], items?:[{workflowId?, id, runId?, date?}], source?, scope?}` — delete many tracker rows + scoped screenshots. Operation footer sends `source:"operation-view"` + `scope:"visible-view"` with resolved visible targets; legacy callers default to queue-panel/group. | `DeleteAllButton` and `OperationFooterActions` |
| `/api/workflow-presentation` | GET | Workflow names, labels and override flags | [Editor](frontend-map.md#editor-and-synthetic-pages) via `useWorkflowPresentation` |
| `/api/workflow-presentation/:workflow` | GET | Base and effective metadata, override and scheme library | `useWorkflowPresentation` |
| `/api/workflow-presentation/:workflow` | POST | Validates and saves an override | `useWorkflowPresentation` |
| `/api/workflow-presentation/:workflow` | DELETE | Removes the override | `useWorkflowPresentation` |
| `/api/workflow-presentation/:workflow/preview` | POST | Projects the override against sample data without saving | `useWorkflowPresentation` |
| `/api/workflow-design/:workflow` | GET | Stored design specification | `useWorkflowDesign` |
| `/api/workflow-design/:workflow` | POST | Saves the specification and generated brief and returns both paths | `useWorkflowDesign` |
| `/api/workflow-design/:workflow` | DELETE | Removes the stored design | `useWorkflowDesign` |
| `/api/run-with-data` | POST | Body: `{workflow, id, data}`. Re-enqueues with `prefilledData` channel; kernel merges into ctx.data + workflow's extraction gate skips. | `EditDataTab` |
| `/api/cancel-queued` | POST | Body: `{workflow, id, runId?, scope?, ocrSessionId?, parentRunId?, parentWorkflow?, parentItemId?, formType?, reason?}`. Normal queued rows cancel the SQLite task/attempt, write completed `worker_commands.cancel_task`, emit JSONL audit + tracker `failed` with `step:"cancelled"`, and return 409 if claimed. OCR prep rows set `ocrSessionId` and route through central action dispatch to OCR discard instead. | `RowCancelButton` via `useWorkflowActionDispatcher` |
| `/api/cancel-running` | POST | Body: `{workflow, id, runId}`. Queues `worker_commands.cancel_task` for the owning worker; cooperative cancel happens at the next kernel step boundary. | `RowCancelButton` via `useWorkflowActionDispatcher` |
| `/api/save-data` | POST | Body: `{workflow, id, date?, data}`. Persists ad-hoc data edits to the tracker row without re-enqueuing. | `EditDataTab` (save without re-run) |
| `/api/delete-entry` | POST | Body: `{workflow, id, date?}`. Deletes a single tracker row and its scoped screenshots. | single-row `DeleteButton` via `useWorkflowActionDispatcher` |
| `/api/browser/kill` | POST | Body: `{browserProcessId}` or `{pid}`. Kills only the recorded browser process row and records a `kill_browser` command. | _no React consumer today_ — prefer row cancel or daemon stop controls |
| `/api/browser/refresh` | POST | Body: `{workflow, instance, systemId}`. Queues `refresh_browser`; daemon reloads the active tab for the target system without reopening. | `WorkflowBox` browser menu |
| `/api/browser/reopen` | POST | Body: `{workflow, instance, systemId}`. Queues `reopen_browser`; daemon opens a fresh tab and re-navigates (no Duo). | `WorkflowBox` browser menu |
| `/api/browser/focus` | POST | Body: `{workflow, instance, systemId}`. Queues `focus_browser`; brings the target browser window to front. | `WorkflowBox` browser menu |
| `/api/browser/check` | POST | Body: `{workflow, instance, systemId}`. Queues `health_check` for the target system; result surfaces in the next session event. | `WorkflowBox` browser menu |
| `/api/browser/auto-recovery` | POST | Body: `{workflow, instance, systemId, paused}`. Queues `set_auto_recovery`; toggles the tiered auto-recovery policy for the target system. | `WorkflowBox` auto-recovery toggle |
| `/api/browser/screenshot` | GET | Requires `workflow`, `instance` and `systemId`. Returns a PNG screenshot. | `WorkflowBox` screenshot preview |
| `/api/worker/drain` | POST | Body: `{workerId}`. Queues `drain_worker`; worker stops after the current item without failing queued work. | _no React consumer today_ |
| `/api/worker/stop` | POST | Body: `{workerId}`. Queues `stop_worker`; worker shuts down and hard-kills its active browser only on this explicit stop path. | _no React consumer today_ |
| `/api/queue/bump` | POST | Body: `{workflow, id, runId?}`. Bumps a queued SQLite task priority so it is claimed next; legacy JSONL rewrite only applies when no task row exists. 409 if claimed. | `BumpButton` |
| `/api/queue-depth` | GET | `{workflow: depth}` map (count of queued SQLite tasks per workflow, legacy JSONL fallback when no task rows exist). | `useQueueDepth` is outside the production render path |
| `/api/daemons` | GET | `DaemonInfo[]` — SQLite workers plus lockfile fallback, heartbeat age, current item/run, and scoped browser processes. | `useDaemons` is outside the production render path |
| `/api/daemons/spawn` | POST | Body: `{workflow, count?}`. Fire-and-forget spawn. | `AddWorkerButton` |
| `/api/daemons/stop` | POST | Body: `{workflow?, force?}`. Workflow-level multi-daemon stop / drain. | _no React consumer today_ |
| `/api/daemon/stop` | POST | Body: `{workflow, force?}`. Workflow-scoped stop — tears down EVERY daemon for the workflow and fails its in-flight items. | Queue Stop All uses `/api/cancel-active-bulk` |
| `/api/daemon/stop-instance` | POST | Body: `{workflow, instance, force?}`. Per-instance stop — stops ONE daemon (resolved from the instance's `workflow_start.pid`); the daemon reassigns its in-flight item to a surviving peer (`reassign: true`) or fails it if it was the last. Returns `{ok, daemonStopped, browsersKilled, reassignable}`. | `WorkflowBox` `StopPill` |
| `/api/selector-warnings?days=N` | GET | `SelectorWarningRow[]` grouped by label | No mounted consumer |
| `/api/failures` | GET | `FailureRow[]` — `failed` entries on the active date across all workflows, latest run per `(workflow,id)` | [Inbox](frontend-map.md#feedback-and-recovery) when open or failures are counted |
| `/events/hub?subs=<encoded JSON>` | SSE | `{sub, data, event?}` envelopes per subscription | `lib/sse-hub.ts` — all real-time hooks use `sseHub.subscribe(topic, …)`; registry in `topics.ts`, emitters in `topics-emitters.ts` |

## Data Types (shared between backend and frontend)

```typescript
// packages/tracker/src/jsonl.ts (backend) and apps/dashboard/src/components/shared/types.ts (frontend)

interface TrackerEntry {
  workflow: string;
  timestamp: string;
  id: string;            // email, doc ID, employee ID, search name
  runId: string;         // "{id}#{runNumber}" — isolates re-runs
  status: "pending" | "running" | "done" | "failed" | "skipped";
  step?: string;
  data?: Record<string, string>;
  error?: string;
}

interface LogEntry {
  workflow: string;
  itemId: string;        // matches TrackerEntry.id
  runId: string;         // matches TrackerEntry.runId
  level: "step" | "success" | "error" | "waiting" | "warn" | "debug";
  message: string;
  ts: string;
}
```

## JSONL Files (`.tracker/`)

```
.tracker/rows/{workflow}-{YYYY-MM-DD}.jsonl  ← TrackerEntry lines
.tracker/logs/{workflow}-{YYYY-MM-DD}.jsonl  ← LogEntry lines
.tracker/sessions/{YYYY-MM-DD}.jsonl         ← SessionEvent lines
```

- Append-only. One line per event.
- Multiple entries per ID (status changes emit new lines).
- Frontend dedupes by ID (keeps latest entry per ID).
- **Tracker JSONL** older than **30 days** (by filename date) is pruned on dashboard startup and throttled on each `GET /api/preflight` (same threshold). Screenshot cleanup is lifecycle-tied through `sweepStaleRunScreenshots` on dashboard startup and interval; `npm run clean:tracker` remains the manual cleanup path (default **7** days, optional `--screenshots-only`).

## How Frontend Processes Data

### Entry Deduplication & Ordering

The entries stream provides snapshots for the selected workflow and day. The [queue owners](frontend-map.md#style-and-state-boundaries) reconcile entries, choose merged primaries and apply the selected display order.

### Log Deduplication (consecutive duplicates)

```
Raw log entries for a run
  → Walk array sequentially
  → If current.message === previous.message: increment counter
  → Else: emit previous with count badge if count > 1, reset
  → Result: "Extracted field data x4" instead of 4 identical lines
```

Dashboard display strips one leading bracketed source prefix from each log message (for example `[ocr]` or `[oath/match]`) while leaving the stored JSONL message untouched. Keep new operator-facing phase context in plain text (`Phase: matching`) rather than relying on repeated source tags.

### Run Isolation

The same item ID can have multiple attempts. The dashboard pools `/api/runs` responses for merged members and subscribes to logs and events by the selected item and run. See [attempt selection](frontend-map.md#style-and-state-boundaries).

## Workflow-Specific Configuration

The server exposes workflow labels, steps, detail fields and presentation metadata through `/api/workflow-definitions`. See the [registry](../../packages/workflows/src/metadata.ts), [workflow vocabulary](workflow-vocabulary.md#the-row-archetypes) and [dashboard consumers](frontend-map.md#choose-a-surface).

Current consumption:

| Workflow | Archetype | Primary ID | Name Source | Steps | Detail Fields |
|----------|-----------|-----------|-------------|-------|---------------|
| `onboarding` | `operation` | email | `data.firstName + data.lastName` | crm-auth → extraction → pdf-download → ucpath-auth → person-search → i9-creation → transaction | Employee, Email, Dept #, Position #, Wage, Eff Date, I9 Profile |
| `separations` | `single` | doc ID | `data.name \|\| data.employeeName` | launching → authenticating → kuali-extraction → kronos-search → ucpath-job-summary → ucpath-transaction → kuali-finalization | Employee, EID, Doc ID |
| `person-lookup` | `single` | name or EID | `data.searchName` | auth:ucpath → auth:crm → searching → cross-verification → active-status | Search, EID, Dept, HR Status, Start Date, End Date |
| `kronos-reports` | `operation` | employee ID | `data.name` | searching → extracting → downloading | Employee, ID |
| `work-study` | `single` | empl ID | `data.name` | ucpath-auth → transaction | Empl ID, Effective Date |
| `emergency-contact` | `operation` | `p{NN}-{emplId}` | `data.employeeName` | navigation → fill-form → save | Employee, Empl ID, Contact, Relationship |
| `oath-signature` | `single` | empl ID | `data.name` | ocr → ucpath-auth → transaction | Employee, Empl ID, Signature Date |
| `oath-upload` | `single` | session ID | (PDF filename / hash) | delegate-signatures → servicenow-auth → open-hr-form → fill-form → submit | PDF, Signers, HR ticket #, Filed, Status |
| `ocr` | `preview` | session ID | (PDF filename) | upload → ocr → matching → disambiguating → awaiting-approval → approved/discarded | PDF, Form type, Pages, Records |
| `crm-doc-download` | `single` | email or doc ID | `data.name` | crm-auth → download | Employee, Email, Doc URL |
| `onbase` | `operation` | (session/PDF) | (PDF filename) | ocr → import | PDF, Doc Type, Pages, Status |
| `sharepoint-download` | `single` | URL or label | (file label) | login → download | Label, Output path |
| `i9-lookup` | `single` | person name | `data.signerName` | auth:i9 → lookup | Signed By, I-9 Status |

`person-lookup` and delegated-only `i9-lookup` are registered under the dashboard category `Utils`. For Person Lookup date fields, display `data.startDate` as **Start Date** (UCPath Last Hire / first day of service); keep assignment `effectiveDate` / EFFDT as backend matching context, not the operator-facing start date.

## Dashboard subscriptions

[History subscriptions](../../apps/dashboard/src/components/hooks/useSseHistoryStream.ts) replace the log or event window on the first batch of a connection and append subsequent deltas. [Startup checks](../../apps/dashboard/src/components/hooks/usePreflight.ts) warm roster and form caches and warn on failed checks. See the frontend map for [read and draft lifetimes](frontend-map.md#style-and-state-boundaries), [notifications and toasts](frontend-map.md#feedback-and-recovery), [visual decisions](frontend-map.md#design-decisions) and the [component index](frontend-map.md#component-index).

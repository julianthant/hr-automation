# Operate the local dashboard

Use these controls for an operator's requested work on the intended profile and workspace. Starting the server can resume outstanding work. A run, retry, approval or upload can log in, create documents or change HR records. A stop can interrupt other work. Check the requested scope before acting. For repository verification use [offline fixtures](../../.agents/skills/custom-hr-e2e-test/SKILL.md).

## Start and review a run

1. Open the [Windows app](../../windows/README.md#first-launch-and-work-files). For a [configured checkout](../../AGENTS.md#windows-setup), run `npm.cmd run dashboard` from the root in PowerShell. It opens the development UI and starts the local server on port 3838 by default. `npm.cmd run dashboard:prod` serves an existing dashboard build. Use one server for the workspace. Vite alone supplies no workflow backend.
2. Select the workflow and check its [input or upload options](../../packages/domain/src/dashboard-run-surfaces.ts). Use the dashboard for starts. It handles worker dispatch. Complete any setup shown by the app. Expect authentication during work and respond only to an expected sign-in if prompted.
3. For typed input, check the mode, parsed items, count, preset, omitted steps and run settings. Use only [supported options](../../packages/contracts/src/input-run-registry.ts). Dry run is workflow-specific. [Onboarding](../workflow/onboarding.md#drafts-and-receipts) can leave a draft and [Separations](../workflow/separations.md) can fill fields. Check the actual write boundaries before proceeding.
4. Review the server checks and start once. Watch the queue for the intended items. If a response is lost, reconcile the queue, history and any external receipt before repeating a request.

For PDF uploads use the [workflow's upload dialog](../../apps/dashboard/src/lib/run-modal-registry.ts). Check the file, target, form, roster, duplicate warning and available dry-run options. The [dialog](../../apps/dashboard/src/components/run-modal/RunModal.tsx) sends multipart field `pdf` with mode-specific fields. `POST /api/ocr/prepare` starts preparation. Review the source pages and corrections before [approval](../workflow/ocr.md#approval-and-retry-ownership). Full Oath processing can dispatch signatures and a ticket. Upload-only uses `POST /api/oath-upload/start` and can file a ticket directly. Check [existing tickets](../workflow/oath-upload.md#ticket-reconciliation) before retrying.

## Monitor and decide

Select the workflow, date, item and attempt. Read its step, logs, result and child rows. Check for review pauses, failures, skipped work and cancellation. A completed lookup can return a negative result. An idle or missing worker, disconnected stream or timeout cannot establish completion. Keep names, identifiers, tokens, logs, screenshots, file paths and response bodies inside the operator environment. Report counts and unresolved outcomes without personal details.

| Intent | Scope and consequence |
| --- | --- |
| Review identity | For Onboarding and Separations, compare the proposed identity with the source and the displayed UCPath person. Approving a verified EID requeues work. **Not this person** on Onboarding excludes that candidate and requeues the input. Dismiss records the decision without requeuing. If identity is uncertain, leave it unresolved. [Process EID](roster-checks.md#look-up-ucpath-employee-ids) is a separate lookup. |
| Cancel work | Choose the single row, the intended group action or the visible active targets. An operation's descendant action excludes the root. A missing task can [fall back to its descendants](../../packages/operations/src/control/actions/perform-workflow-action.ts). OCR preparation uses the session and parent context for discard. Check settlement for each target. Cancellation cannot undo a submitted transaction. |
| Stop workers | The drawer's stop is per instance. A workflow stop reaches multiple workers and can signal other workflow processes. A forced workflow stop can also terminate browsers and cancel queued items. Use a row action for a single item. |
| Retry or rerun | Select the exact attempt. Reconcile any uncertain writes first. Use the original stored input and check the dry-run setting. A task retry gets a fresh attempt and run ID. A rerun can repeat a transaction and may require the dashboard's repeat acknowledgement. Respect unavailable actions, original-option restrictions and workflow-specific [retry rules](../engineering/workspaces.md#write-and-retry-boundaries). Never rebuild sensitive inputs from display text. |

## Local PowerShell reference

Use the dashboard for routine work. These commands target the default loopback listener of an already running, authorized session. Keep variables in a private shell without transcripts or verbose logging. Do not put private literals in command history. Close the shell when done. For a different local port adjust only the port. Keep redirects disabled.

To check the projection and get counts for one workflow, set the workflow key below. The entries response contains today's visible tracker events and can contain multiple events per run. Worker enumeration can mark stale workers. Use the dashboard's selected attempt for progress and history.

```powershell
$base = 'http://127.0.0.1:3838'
$workflow = 'process-eid'
$options = @{ MaximumRedirection = 0; ErrorAction = 'Stop'; TimeoutSec = 15 }
try {
    $health = Invoke-RestMethod @options -Uri "$base/api/v2/projection/health"
    $workers = Invoke-RestMethod @options -Uri "$base/api/daemons?workflow=$workflow"
    $events = Invoke-RestMethod @options -Uri "$base/api/entries?workflow=$workflow"
    [pscustomobject]@{ Workers = @($workers).Count; Events = @($events).Count }
} catch {
    throw 'Dashboard query failed. Check the listener and projection in the app.'
}
```

For a single authorized JSON request, use the same `$base` and `$options` as above. Set `$route` to the exact local path and `$payload` to a PowerShell hashtable with the fields below. For example, a plan uses `$route = '/api/runs/plan'` and `$payload = $draft`. Planning can read the roster. It does not dispatch. A start, direct enqueue or control request acts on real work.

```powershell
if ($route -cnotmatch '^/api/[a-z-]+(/[a-z-]+)*$' -or $payload -isnot [hashtable]) { throw 'Check the request' }
$reply = $null
try {
    $session = Invoke-RestMethod @options -Uri "$base/api/operator/session"
    if ($session.header -ne 'x-hr-auto-operator-token' -or !$session.token) { throw 'Session unavailable' }
    $headers = @{ 'x-hr-auto-operator-token' = $session.token }
    $json = ConvertTo-Json -InputObject $payload -Depth 20 -Compress
    $reply = Invoke-RestMethod @options -Uri "$base$route" -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json))
    if ($reply.ok -ne $true) { throw 'Request rejected' }
} catch {
    throw 'Check the requested action and actual state in the dashboard before trying again.'
} finally {
    $headers = $session = $json = $payload = $route = $null
}
```

Keep the [operator session](../../apps/server/src/http/security.ts) token separate from the plan token. Inspect the result privately. A successful response can mean acceptance only. Check per-item errors even on HTTP success.

| POST path | [Request fields](../../apps/server/src/http/request-schemas.ts) and result |
| --- | --- |
| `/api/runs/plan` | Send the [draft](../../packages/contracts/src/run-launch.ts) directly. For a new single-sheet lookup, `$draft = @{ kind = 'new'; workflow = 'process-eid'; text = $sheet; dryRun = $false; priority = $false; preset = 'full' }` uses the requested worksheet label. Review `$reply.result.count`, `omitted` and `confirmRepeat`. |
| `/api/runs/start` | Only after review, use `@{ draft = $draft; token = $reply.result.token; acknowledged = $acknowledged }` with the unchanged draft and the actual boolean decision on any repeat warning. The [server](../../packages/operations/src/run-launch.ts) rechecks the plan. Tokens expire after five minutes and repeated starts on one ticket share the dispatch. |
| `/api/enqueue` | [Direct dispatch](../../apps/server/src/http/routes/enqueue.ts) takes `workflow` and a nonempty `inputs` array of [workflow objects](../../packages/contracts/src/inputs/). Supported dry-run flags belong on each input. Optional `parallelWorkers` accepts auto or 1–8. HTTP 202 counts submitted inputs before background work finishes. Use the launcher for plan review and reruns. |
| `/api/eid-approval/approve`, `/api/eid-approval/not-this-person`, `/api/eid-approval/dismiss` | Target `workflow`, `id`, `runId` and `date`. Supply `eid` for approval or exclusion. See [identity handling](../../packages/operations/src/control/ops/eid-approval.ts). |
| `/api/retry` | `workflow` and item `id` are required. Include the selected `runId` and `date` to identify the attempt. For a launcher rerun, `/api/runs/source` reads `workflow`, `id` and `runId` before planning the versioned rerun draft. |
| `/api/cancel-queued` | The [row control](../../apps/dashboard/src/lib/row-cancel-request.ts) uses `workflow`, `id`, `runId`, `scope` set to `row` and current `status` (`pending` or `running`). Use the dashboard for tree and OCR targets. |
| `/api/cancel-active-bulk` | Send `workflow` and explicit `items`, each with `id`, current `status` and selected `runId`. Check `count` and `errors` for [partial success](../../apps/server/src/http/routes/ops.ts). |
| `/api/daemon/stop-instance`, `/api/daemon/stop` | Use `workflow` and `instance` for one worker. The [workflow-wide stop](../../packages/runtime/src/control/stop-workflow.ts) takes `workflow` and optional `force`. |

Check the [route list](../../apps/server/src/http/manifest.ts) and [launch responses](../../apps/server/src/http/routes/run-launch.ts) when troubleshooting. Keep authentication enabled. A rejected request, missing projection or expired plan calls for a fresh state check.

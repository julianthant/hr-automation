import { parseTrackerRow } from '../../_utils/observed-events.js'
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { emitTrackerRow } from '@hr-automation/tracker/jsonl'
import type { SystemConfig } from '@hr-automation/runtime/kernel/types'
import { rowsDir } from '@hr-automation/tracker/paths'
import { runIdFragment, tracePrefix } from '@hr-automation/domain/queue-trace-id'

const TMP = () => mkdtempSync(join(tmpdir(), 'hrauto-runwf-kind-'))

const fakeLaunch = async ({ system: _system }: { system: SystemConfig }) => ({
  page: {
    bringToFront: async () => {},
    goto: async () => {},
    waitForTimeout: async () => {},
    isClosed: () => false,
    url: () => 'about:blank',
    evaluate: async () => 1,
    screenshot: async () => {},
  } as unknown as import('playwright').Page,
  context: { close: async () => {} } as unknown as import('playwright').BrowserContext,
  browser: null as never,
})

const wf = defineWorkflow({
  name: 'test-kind-trace',
  code: 'kt',
  inputSubject: 'pdf',
  systems: [{ id: 'sys', login: async () => {} }],
  steps: ['go'] as const,
  schema: z.object({ doc: z.string() }),
  handler: async (ctx) => { ctx.markStep('go') },
})

function readRows(dir: string): Array<{ status: string; data?: Record<string, string> }> {
  const file = readdirSync(rowsDir(dir)).find(
    (f) => f.startsWith('test-kind-trace-') && f.endsWith('.jsonl'),
  )
  assert.ok(file, 'tracker jsonl file should exist')
  return readFileSync(join(rowsDir(dir), file), 'utf8').trim().split('\n').map(parseTrackerRow)
}

test('runWorkflow seeds queueRowKind + __traceId onto every row (not just pending)', async () => {
  const dir = TMP()
  await runWorkflow(wf, { doc: 'scan.pdf' }, {
    launchFn: fakeLaunch,
    trackerDir: dir,
    preAssignedRunId: 'aaaabbbb-1111-2222-3333-444455556666',
  })

  const rows = readRows(dir)
  const live = rows.filter((r) => r.status === 'running' || r.status === 'done')
  assert.ok(live.length > 0, 'should have at least one running/done row')
  for (const row of live) {
    assert.equal(row.data?.queueRowKind, 'file', `live row (${row.status}) must carry queueRowKind`)
    assert.match(row.data?.__traceId ?? '', /^kt-\d{6}-aaaa$/, `live row (${row.status}) must carry a kt-prefixed trace id`)
  }
})

test('runWorkflow stamps a trace id on bare in-process runs before the pending row', async () => {
  const dir = TMP()
  await runWorkflow(wf, { doc: 'scan.pdf' }, {
    launchFn: fakeLaunch,
    trackerDir: dir,
  })

  const rows = readRows(dir)
  const traceIds = new Set(rows.map((row) => row.data?.__traceId).filter(Boolean))
  assert.equal(traceIds.size, 1, 'pending/running/done rows should share one frozen trace id')
  const [traceId] = traceIds
  assert.match(traceId ?? '', /^kt-\d{6}-[a-z0-9]{4}$/)
  assert.notEqual(traceId, undefined)
})

test('runWorkflow reuses the trace id frozen on the run\'s pending row (delegation case)', async () => {
  const dir = TMP()
  const runId = 'ccccdddd-1111-2222-3333-444455556666'
  const frozen = 'os-053126155123-cccc'

  emitTrackerRow(
    {
      workflow: 'test-kind-trace',
      timestamp: new Date().toISOString(),
      id: 'item-1',
      runId,
      parentRunId: 'parent-1',
      status: 'pending',
      data: { archetype: 'preview', queueRowKind: 'file', __traceId: frozen },
    },
    dir,
  )

  await runWorkflow(wf, { doc: 'scan.pdf' }, {
    launchFn: fakeLaunch,
    trackerDir: dir,
    itemId: 'item-1',
    preAssignedRunId: runId,
    parentRunId: 'parent-1',
  })

  const rows = readRows(dir)
  const live = rows.filter((r) => r.status === 'running' || r.status === 'done')
  assert.ok(live.length > 0, 'should have at least one running/done row')
  for (const row of live) {
    assert.equal(row.data?.__traceId, frozen, `live row (${row.status}) must reuse the frozen trace id, not recompute`)
    assert.equal(row.data?.queueRowKind, 'file')
  }
})

test('runWorkflow composes <rootTracePrefix>-<ownRunId4> onto every live row when no pending row is frozen', async () => {
  const dir = TMP()
  const runId = 'eeeeffff-1111-2222-3333-444455556666'
  const ROOT_PREFIX = 'ou-090553'
  const expected = `${ROOT_PREFIX}-${runIdFragment(runId)}`

  await runWorkflow(
    wf,
    {
      doc: 'scan.pdf',
      __runtimeOptions: { rootTracePrefix: ROOT_PREFIX },
    } as unknown as { doc: string },
    {
      launchFn: fakeLaunch,
      trackerDir: dir,
      itemId: 'item-root-trace',
      preAssignedRunId: runId,
      parentRunId: 'ocr-root-run',
    },
  )

  const rows = readRows(dir)
  const live = rows.filter((r) => r.status === 'running' || r.status === 'done')
  assert.ok(live.length > 0, 'should have at least one running/done row')
  for (const row of live) {
    assert.equal(row.data?.__traceId, expected, `live row (${row.status}) composes <prefix>-<ownRunId4>`)
    assert.equal(tracePrefix(row.data?.__traceId), ROOT_PREFIX, `live row (${row.status}) shares the root prefix`)
  }
})

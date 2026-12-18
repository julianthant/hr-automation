import { parseTrackerRow } from '../../_utils/observed-events.js'
import { privateValue } from "@hr-automation/platform/private-data";
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { buildInitialTrackerData } from "@hr-automation/runtime/kernel/workflow";
import type { SystemConfig } from '@hr-automation/runtime/kernel/types'
import { rowsDir } from '@hr-automation/tracker/paths'

const TMP = () => mkdtempSync(join(tmpdir(), 'hrauto-initdata-'))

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

test('runWorkflow: initialData result merges into pending entry data', async () => {
  const dir = TMP()

  const wf = defineWorkflow({
    name: 'test-initdata',
    systems: [{ id: 'sys', login: async () => {} }],
    steps: ['go'] as const,
    schema: z.object({ names: z.array(z.string()) }),
    detailFields: [{ key: 'summary', label: 'Summary' }],
    getName: (d) => d.summary ?? '',
    getId: (d) => d.summary ?? '',
    initialData: (input) => ({ summary: input.names.join('|'), count: input.names.length }),
    handler: async (ctx) => { ctx.markStep('go') },
  })

  await runWorkflow(wf, { names: ['Zaw', 'Thant'] }, { launchFn: fakeLaunch, trackerDir: dir })

  const files = readdirSync(rowsDir(dir)).filter((f) => f.startsWith('test-initdata-') && f.endsWith('.jsonl'))
  assert.ok(files.length > 0, 'tracker jsonl file should exist')
  const lines = readFileSync(join(rowsDir(dir), files[0]), 'utf8').trim().split('\n').map(parseTrackerRow)
  const pending = lines.find((l) => l.status === 'pending')
  assert.ok(pending, 'pending entry should exist')
  assert.equal(pending.data?.summary, 'Zaw|Thant')
  assert.equal(pending.data?.count, '2')
  assert.equal(pending.data?.__name, 'Zaw|Thant', 'getName should have stamped __name from initialData')
  assert.equal(pending.data?.__id, 'Zaw|Thant', 'getId should have stamped __id from initialData')
})

test('runWorkflow: without initialData, pending data.__name is empty', async () => {
  const dir = TMP()

  const wf = defineWorkflow({
    name: 'test-noinit',
    systems: [{ id: 'sys', login: async () => {} }],
    steps: ['go'] as const,
    schema: z.object({ names: z.array(z.string()) }),
    getName: (d) => d.name ?? '',
    getId: (d) => d.name ?? '',
    handler: async (ctx) => { ctx.markStep('go') },
  })

  await runWorkflow(wf, { names: ['x'] }, { launchFn: fakeLaunch, trackerDir: dir })

  const files = readdirSync(rowsDir(dir)).filter((f) => f.startsWith('test-noinit-') && f.endsWith('.jsonl'))
  const lines = readFileSync(join(rowsDir(dir), files[0]), 'utf8').trim().split('\n').map(parseTrackerRow)
  const pending = lines.find((l) => l.status === 'pending')
  assert.ok(pending)
  assert.equal(pending.data?.__name, '')
})

test('buildInitialTrackerData stamps single queue titles from operator subject', () => {
  const wf = defineWorkflow({
    name: 'queue-title-test',
    systems: [],
    steps: ['done'] as const,
    schema: z.object({ name: z.string() }),
    queueTitle: { kind: 'single' },
    operatorSubject: (input) => ({ kind: 'person', label: input.name }),
    handler: async () => {},
  })

  const data = buildInitialTrackerData(wf, { name: privateValue("name:17a6fb0c3906628f") })

  assert.equal(data.__queueTitle, privateValue("name:17a6fb0c3906628f"))
  assert.equal(data.__queueTitleKind, 'single')
})

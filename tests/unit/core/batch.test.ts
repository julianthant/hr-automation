import { parseTrackerRow } from '../../_utils/observed-events.js'
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runWorkflowBatch } from "@hr-automation/runtime/kernel/workflow";
import { dateLocal } from '@hr-automation/tracker/jsonl'
import { readSessionEvents } from '@hr-automation/tracker/session-events'
import { rowFilePath } from '@hr-automation/tracker/paths'

function fakeSlot() {
  return {
    page: { goto: async () => {}, isClosed: () => false, bringToFront: async () => {} } as unknown as import('playwright').Page,
    context: { close: async () => {} } as never,
    browser: { close: async () => {} } as never,
  }
}

function readTrackerEntries(dir: string, workflow: string) {
  const today = dateLocal()
  const path = rowFilePath(workflow, today, dir)
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf-8')
    .split('\n')
    .filter(Boolean)
    .map(parseTrackerRow)
}

function cleanupDir(dir: string) {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
}

test('runWorkflowBatch (sequential): processes items in order, browsers reused', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'batch-seq-'))
  t.onTestFinished(() => cleanupDir(tmp))
  const processed: string[] = []
  let launchCalls = 0

  const wf = defineWorkflow({
    name: 'batch-seq',
    systems: [{ id: 'ucpath', login: async () => {} }],
    steps: ['s1'] as const,
    schema: z.object({ name: z.string() }),
    batch: { mode: 'sequential' },
    handler: async (ctx, data) => {
      processed.push(data.name)
      await ctx.step('s1', async () => {})
    },
  })

  const result = await runWorkflowBatch(
    wf,
    [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
    {
      launchFn: () => { launchCalls++; return Promise.resolve(fakeSlot()) },
      trackerDir: tmp,
    },
  )

  assert.deepEqual(processed, ['a', 'b', 'c'])
  assert.equal(launchCalls, 1, 'browser should launch once and be reused')
  assert.equal(result.total, 3)
  assert.equal(result.succeeded, 3)
  assert.equal(result.failed, 0)
})

test('runWorkflowBatch (sequential): continues after one item fails', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'batch-fail-'))
  t.onTestFinished(() => cleanupDir(tmp))
  const wf = defineWorkflow({
    name: 'batch-fail',
    systems: [],
    steps: ['s1'] as const,
    schema: z.object({ ok: z.boolean() }),
    batch: { mode: 'sequential' },
    handler: async (_ctx, data) => {
      if (!data.ok) throw new Error('deliberate')
    },
  })
  const result = await runWorkflowBatch(
    wf,
    [{ ok: true }, { ok: false }, { ok: true }],
    { launchFn: () => Promise.resolve(fakeSlot()), trackerDir: tmp },
  )
  assert.equal(result.succeeded, 2)
  assert.equal(result.failed, 1)
  assert.equal(result.errors[0].error, 'deliberate')
})

test('runWorkflowBatch (preEmitPending): emits pending for all items with a pre-assigned runId', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'batch-pre-'))
  t.onTestFinished(() => cleanupDir(tmp))
  const pendingEmissions: Array<{ id: string; runId: string }> = []
  const wf = defineWorkflow({
    name: 'batch-pre',
    systems: [],
    steps: ['s1'] as const,
    schema: z.object({ id: z.string() }),
    batch: { mode: 'sequential', preEmitPending: true },
    handler: async () => {},
  })
  await runWorkflowBatch(
    wf,
    [{ id: '1' }, { id: '2' }, { id: '3' }],
    {
      launchFn: () => Promise.resolve(fakeSlot()),
      trackerDir: tmp,
      onPreEmitPending: (item, runId) =>
        pendingEmissions.push({ id: (item as { id: string }).id, runId }),
    },
  )
  assert.deepEqual(
    pendingEmissions.map((e) => e.id),
    ['1', '2', '3'],
  )
  for (const emission of pendingEmissions) {
    assert.ok(emission.runId && typeof emission.runId === 'string', 'runId must be provided')
  }
  const unique = new Set(pendingEmissions.map((e) => e.runId))
  assert.equal(unique.size, 3, 'runIds must be unique per item')
})

test('runWorkflowBatch sequential emits per-item tracker entries', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'batch-tracker-'))
  t.onTestFinished(() => cleanupDir(tmp))
  const wfName = `batch-tracker-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  const wf = defineWorkflow({
    name: wfName,
    systems: [{ id: 'x', login: async () => {} }],
    steps: ['only'] as const,
    schema: z.object({ k: z.string() }),
    batch: { mode: 'sequential' },
    handler: async (ctx) => {
      await ctx.step('only', async () => {})
    },
  })

  const result = await runWorkflowBatch(
    wf,
    [{ k: 'a' }, { k: 'b' }],
    { launchFn: () => Promise.resolve(fakeSlot()), trackerDir: tmp },
  )
  assert.equal(result.succeeded, 2)
  assert.equal(result.failed, 0)

  const entries = readTrackerEntries(tmp, wfName)
  assert.ok(entries.length >= 6, `expected ≥6 tracker entries, got ${entries.length}`)
  assert.ok(entries.some((e) => e.status === 'pending'), 'missing pending status')
  assert.ok(entries.some((e) => e.status === 'running'), 'missing running status')
  assert.ok(entries.some((e) => e.status === 'done'), 'missing done status')

  const byRun = new Map<string, Set<string>>()
  for (const e of entries) {
    const rid = e.runId
    assert.ok(rid)
    if (!byRun.has(rid)) byRun.set(rid, new Set())
    byRun.get(rid)!.add(e.status)
  }
  assert.equal(byRun.size, 2, 'expected 2 distinct runIds')
  for (const statuses of byRun.values()) {
    assert.ok(statuses.has('pending'), 'run missing pending')
    assert.ok(statuses.has('done'), 'run missing done')
  }
})

test('runWorkflowBatch sequential: emits exactly one workflow_start + one workflow_end(done) per batch', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'batch-one-instance-'))
  t.onTestFinished(() => cleanupDir(tmp))
  const wfName = `batch-oneinst-${Date.now()}`

  const wf = defineWorkflow({
    name: wfName,
    systems: [{ id: 'ucpath', login: async () => {} }],
    steps: ['s1'] as const,
    schema: z.object({ k: z.string() }),
    batch: { mode: 'sequential' },
    handler: async (ctx) => { await ctx.step('s1', async () => {}) },
  })

  await runWorkflowBatch(
    wf,
    [{ k: 'a' }, { k: 'b' }, { k: 'c' }],
    {
      launchFn: () => Promise.resolve(fakeSlot()),
      trackerDir: tmp,
      deriveItemId: (item: unknown) => (item as { k: string }).k,
    },
  )

  const events = readSessionEvents(tmp)
  assert.ok(events.length > 0, 'session events written')
  const starts = events.filter((e) => e.type === 'workflow_start')
  const ends = events.filter((e) => e.type === 'workflow_end')
  assert.equal(starts.length, 1, 'one workflow_start per sequential batch')
  assert.equal(ends.length, 1, 'one workflow_end per sequential batch')
  assert.equal(ends[0].finalStatus, 'done')

  const entries = readTrackerEntries(tmp, wfName)
  const dones = entries.filter((e) => e.status === 'done')
  assert.equal(dones.length, 3, 'three done entries (one per item)')
  const instance = dones[0].data?.instance
  assert.ok(instance, 'instance stamped on done entries')
  assert.ok(
    dones.every((e) => e.data?.instance === instance),
    'all sequential items share the batch instance',
  )
})

test('runWorkflowBatch sequential emits per-item failed tracker entry and continues', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'batch-tracker-fail-'))
  t.onTestFinished(() => cleanupDir(tmp))
  const wfName = `batch-tracker-fail-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  const wf = defineWorkflow({
    name: wfName,
    systems: [{ id: 'x', login: async () => {} }],
    steps: ['only'] as const,
    schema: z.object({ ok: z.boolean() }),
    batch: { mode: 'sequential' },
    handler: async (ctx, data) => {
      await ctx.step('only', async () => {
        if (!data.ok) throw new Error('deliberate')
      })
    },
  })

  const result = await runWorkflowBatch(
    wf,
    [{ ok: true }, { ok: false }, { ok: true }],
    { launchFn: () => Promise.resolve(fakeSlot()), trackerDir: tmp },
  )
  assert.equal(result.succeeded, 2)
  assert.equal(result.failed, 1)

  const entries = readTrackerEntries(tmp, wfName)
  assert.ok(entries.some((e) => e.status === 'failed'), 'expected a failed entry')
  assert.ok(entries.some((e) => e.status === 'done'), 'expected a done entry (loop continued)')
})

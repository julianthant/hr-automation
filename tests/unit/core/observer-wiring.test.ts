import { parseTrackerRow } from '../../_utils/observed-events.js'
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import type { SystemConfig } from '@hr-automation/runtime/kernel/types'
import { readSessionEvents } from '@hr-automation/tracker/session-events'
import { rowsDir } from '@hr-automation/tracker/paths'

const TMP = () => mkdtempSync(join(tmpdir(), 'hrauto-observer-'))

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

function readSessions(dir: string) {
  return readSessionEvents(dir)
}

test('runWorkflow: observer bridges Session.launch hooks to sessionCtx + setStep', async () => {
  const dir = TMP()
  const loginInstances: Array<string | undefined> = []

  const wf = defineWorkflow({
    name: 'test-obs',
    systems: [{
      id: 'ucpath',
      login: async (_page, instance) => { loginInstances.push(instance) },
    }],
    steps: ['work'] as const,
    schema: z.object({}).passthrough(),
    handler: async (ctx) => { ctx.markStep('work') },
  })

  await runWorkflow(wf, {}, { launchFn: fakeLaunch, trackerDir: dir })

  const events = readSessions(dir)
  const types = events.map((e) => e.type)
  assert.ok(types.includes('workflow_start'), `sessions missing workflow_start: ${types.join(',')}`)
  assert.ok(types.includes('session_create'), `sessions missing session_create: ${types.join(',')}`)
  assert.ok(types.includes('browser_launch'), `sessions missing browser_launch: ${types.join(',')}`)
  assert.ok(types.includes('auth_start'), `sessions missing auth_start: ${types.join(',')}`)
  assert.ok(types.includes('auth_complete'), `sessions missing auth_complete: ${types.join(',')}`)

  assert.equal(loginInstances.length, 1)
  assert.ok(loginInstances[0], 'login received an instance name')
  assert.match(loginInstances[0], /test[-\s]obs/i, `got: ${loginInstances[0]}`)

  const entryFiles = readdirSync(rowsDir(dir)).filter((f) => f.startsWith('test-obs-') && f.endsWith('.jsonl'))
  const lines = readFileSync(join(rowsDir(dir), entryFiles[0]), 'utf8').trim().split('\n').map(parseTrackerRow)
  const runningSteps = lines.filter((l) => l.status === 'running').map((l) => l.step)
  assert.ok(runningSteps.includes('auth:ucpath'), `running entries missing auth:ucpath: ${runningSteps.join(',')}`)
})

test('runWorkflow: observer guards setStep against undeclared step names', async () => {
  const dir = TMP()

  const wf = defineWorkflow({
    name: 'test-undecl',
    systems: [{ id: 'mystery', login: async () => {} }],
    steps: ['work'] as const,
    schema: z.object({}).passthrough(),
    handler: async (ctx) => { ctx.markStep('work') },
  })

  await runWorkflow(wf, {}, { launchFn: fakeLaunch, trackerDir: dir })

  const entryFiles = readdirSync(rowsDir(dir)).filter((f) => f.startsWith('test-undecl-') && f.endsWith('.jsonl'))
  const lines = readFileSync(join(rowsDir(dir), entryFiles[0]), 'utf8').trim().split('\n').map(parseTrackerRow)
  const runningSteps = lines.filter((l) => l.status === 'running').map((l) => l.step)
  assert.ok(!runningSteps.includes('mystery-auth'), 'must not emit unregistered step name')
  const events = readSessions(dir).map((e) => e.type)
  assert.ok(events.includes('auth_start'), 'auth_start still fires even without declared step')
})

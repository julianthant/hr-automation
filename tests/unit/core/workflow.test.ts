import { test, vi, expectTypeOf } from 'vitest'
import assert from 'node:assert/strict'
import { log } from '@hr-automation/tracker/log'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { getByName, clear } from '@hr-automation/runtime/kernel/registry'
import { openControlDb } from '@hr-automation/runtime/control-db'
import { createTaskStore } from '@hr-automation/runtime/task-store'
import { createWorkerStore } from '@hr-automation/runtime/daemon/worker-store'

test('defineWorkflow: registers metadata on construction', () => {
  clear()
  const wf = defineWorkflow({
    name: 'test-wf',
    systems: [{ id: 'ucpath', login: async () => {} }],
    steps: ['a', 'b', 'c'] as const,
    schema: z.object({ x: z.string() }),
    detailFields: ['x'],
    handler: async () => {},
  })
  const meta = getByName('test-wf')
  assert.ok(meta)
  assert.deepEqual(meta.steps, ['auth:ucpath', 'a', 'b', 'c'])
  assert.deepEqual(meta.systems, ['ucpath'])
  // Legacy string-array detailFields are normalized to labeled shape.
  assert.deepEqual(meta.detailFields, [{ key: 'x', label: 'X' }])
  assert.equal(wf.metadata.name, 'test-wf')
})

test('defineWorkflow: warns loudly (does NOT crash) on a second workflow with an already-used explicit code', () => {
  clear()
  const warnSpy = vi.spyOn(log, 'warn').mockImplementation(() => {})
  try {
    defineWorkflow({
      name: 'code-owner',
      code: 'zz',
      systems: [],
      steps: ['a'] as const,
      schema: z.object({}),
      handler: async () => {},
    })
    // A duplicate EXPLICIT code must not crash registration (a trace-id-prefix
    // collision is an observability issue, not an HR-data one) — it surfaces a
    // loud warn instead so a genuine mistake is visible at startup.
    defineWorkflow({
      name: 'code-squatter',
      code: 'zz',
      systems: [],
      steps: ['a'] as const,
      schema: z.object({}),
      handler: async () => {},
    })
    assert.ok(getByName('code-squatter'), 'the second workflow still registers')
    assert.ok(
      warnSpy.mock.calls.some((c) => String(c[0]).includes("code 'zz' is already used")),
      'a collision warning was logged',
    )
  } finally {
    warnSpy.mockRestore()
  }
})

test('defineWorkflow: presets surface on metadata with normalized shape', () => {
  clear()
  const wf = defineWorkflow({
    name: 'preset-meta',
    systems: [{ id: 'ucpath', login: async () => {} }],
    steps: ['extraction', 'verify', 'transaction', 'finalize'] as const,
    schema: z.object({ id: z.string() }),
    presets: [
      {
        id: 'transactions-only',
        label: 'Transactions only',
        skipSteps: ['verify'],
        description: 'Skips verify',
      },
      {
        id: 'finalize-only',
        label: 'Finalize only',
        skipSteps: ['extraction', 'verify', 'transaction'],
      },
    ],
    handler: async () => {},
  })
  assert.deepEqual(wf.metadata.presets, [
    {
      id: 'transactions-only',
      label: 'Transactions only',
      skipSteps: ['verify'],
      description: 'Skips verify',
    },
    {
      id: 'finalize-only',
      label: 'Finalize only',
      skipSteps: ['extraction', 'verify', 'transaction'],
    },
  ])
})

test('defineWorkflow: rejects preset with unknown step name', () => {
  clear()
  const steps = ['a', 'b'] as const
  type Config = Parameters<typeof defineWorkflow<unknown, typeof steps>>[0]
  type PresetStep = NonNullable<Config['presets']>[number]['skipSteps'][number]
  expectTypeOf<PresetStep>().toEqualTypeOf<'a' | 'b'>()
  assert.throws(
    () =>
      defineWorkflow({
        name: 'bad-preset',
        systems: [],
        steps,
        schema: z.object({}),
        presets: [
          { id: 'bad', label: 'Bad', skipSteps: ['c' as unknown as PresetStep] },
        ],
        handler: async () => {},
      }),
    /unknown step/,
  )
})

test('defineWorkflow: rejects duplicate preset ids', () => {
  clear()
  assert.throws(
    () =>
      defineWorkflow({
        name: 'dup-preset',
        systems: [],
        steps: ['a'] as const,
        schema: z.object({}),
        presets: [
          { id: 'p', label: 'P1', skipSteps: ['a'] },
          { id: 'p', label: 'P2', skipSteps: ['a'] },
        ],
        handler: async () => {},
      }),
    /duplicate preset id/,
  )
})

test('defineWorkflow: rejects reserved preset id "full"', () => {
  clear()
  assert.throws(
    () =>
      defineWorkflow({
        name: 'reserved-preset',
        systems: [],
        steps: ['a'] as const,
        schema: z.object({}),
        presets: [
          { id: 'full', label: 'Full', skipSteps: ['a'] },
        ],
        handler: async () => {},
      }),
    /'full' is reserved/,
  )
})

test('defineWorkflow: rejects preset with empty skipSteps', () => {
  clear()
  assert.throws(
    () =>
      defineWorkflow({
        name: 'empty-skip',
        systems: [],
        steps: ['a'] as const,
        schema: z.object({}),
        presets: [
          { id: 'noop', label: 'No-op', skipSteps: [] },
        ],
        handler: async () => {},
      }),
    /must be a non-empty array/,
  )
})

test('defineWorkflow: omitted presets → metadata.presets absent', () => {
  clear()
  const wf = defineWorkflow({
    name: 'no-presets',
    systems: [],
    steps: ['only'] as const,
    schema: z.object({}),
    handler: async () => {},
  })
  assert.equal(wf.metadata.presets, undefined)
})

test('defineWorkflow: step tuple is typed — typo would be a compile error', () => {
  // This test exists to document the intent; the actual check happens at compile time.
  const wf = defineWorkflow({
    name: 'typed-steps',
    systems: [],
    steps: ['only-step'] as const,
    schema: z.object({}),
    handler: async (ctx) => {
      expectTypeOf<typeof ctx.step>().parameter(0).toEqualTypeOf<'only-step'>()
      await ctx.step('only-step', async () => {})
    },
  })
  assert.equal(wf.config.name, 'typed-steps')
})

test('runWorkflow: validates data against schema before launching', async () => {
  const wf = defineWorkflow({
    name: 'validate-test',
    systems: [],
    steps: ['s1'] as const,
    schema: z.object({ n: z.number() }),
    handler: async () => {},
  })
  type Data = z.infer<typeof wf.config.schema>
  type Input = Parameters<typeof runWorkflow<Data, typeof wf.config.steps>>[1]
  expectTypeOf<Input>().toEqualTypeOf<{ n: number }>()
  await assert.rejects(() => runWorkflow(wf, { n: 'not-a-number' } as unknown as Input), /validation/i)
})

test('runWorkflow: invokes handler with ctx.step typed to step names', async () => {
  const emitted: string[] = []
  const wf = defineWorkflow({
    name: 'run-test',
    systems: [],
    steps: ['one'] as const,
    schema: z.object({}),
    handler: async (ctx) => {
      await ctx.step('one', async () => { emitted.push('one-ran') })
    },
  })
  await runWorkflow(wf, {}, {
    launchFn: () => Promise.resolve({
      page: { bringToFront: async () => {} } as unknown as import('playwright').Page,
      context: { close: async () => {} } as never,
      browser: { close: async () => {} } as never,
    }),
    trackerStub: true,
  })
  assert.deepEqual(emitted, ['one-ran'])
})

test('runWorkflow: installs SIGINT handler during handler execution', async () => {
  let observed: number | null = null
  const wf = defineWorkflow({
    name: 'sigint-observe',
    systems: [],
    steps: ['s1'] as const,
    schema: z.object({}),
    handler: async () => {
      observed = process.listeners('SIGINT').length
    },
  })
  const before = process.listeners('SIGINT').length
  await runWorkflow(wf, {}, {
    launchFn: () => Promise.resolve({
      page: { bringToFront: async () => {} } as unknown as import('playwright').Page,
      context: { close: async () => {} } as never,
      browser: { close: async () => {} } as never,
    }),
    trackerStub: true,
  })
  assert.equal(observed, before + 1, 'handler should see a new SIGINT listener installed')
  assert.equal(process.listeners('SIGINT').length, before, 'listener should be removed after')
})

test('runWorkflow: does NOT install SIGINT when trackerStub is false (tracker owns it)', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'sigint-dedup-'))
  t.onTestFinished(() => {
    try { rmSync(tmp, { recursive: true, force: true }) } catch (ignored) { void ignored; }
  })

  const name = `sigint-dedup-${Date.now()}`
  let observed: number | null = null
  const wf = defineWorkflow({
    name,
    code: 'sd', // distinct from the earlier 'sigint-observe' test's implicit 'si' code
    systems: [{ id: 'x', login: async () => {} }],
    steps: ['s1'] as const,
    schema: z.object({}),
    handler: async () => {
      observed = process.listeners('SIGINT').length
    },
  })
  const before = process.listeners('SIGINT').length
  await runWorkflow(wf, {}, {
    launchFn: () => Promise.resolve({
      page: { bringToFront: async () => {} } as unknown as import('playwright').Page,
      context: { close: async () => {} } as never,
      browser: { close: async () => {} } as never,
    }),
    // trackerStub omitted — real tracker path runs with temp dir for isolation
    trackerDir: tmp,
  })
  // During handler execution, only withTrackedWorkflow's handler is installed
  // (exactly +1). If the kernel still installed its own, we'd see +2.
  assert.equal(
    observed,
    before + 1,
    `expected exactly 1 new SIGINT listener during handler (was ${observed} vs baseline ${before})`,
  )
  // After the run, the tracker removes its handler — listener count returns to baseline.
  assert.equal(process.listeners('SIGINT').length, before, 'listener should be removed after')
})

test('runWorkflow: mirrors tracker-enabled in-process runs into SQLite control state', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'workflow-in-process-sqlite-'))
  t.onTestFinished(() => {
    try { rmSync(tmp, { recursive: true, force: true }) } catch (ignored) { void ignored; }
  })

  const wf = defineWorkflow({
    name: `in-process-sqlite-${Date.now()}`,
    systems: [{ id: 'sharepoint', login: async () => {} }],
    steps: ['run'] as const,
    schema: z.object({ sessionId: z.string() }),
    getId: (data) => data.sessionId ?? '',
    handler: async (ctx) => {
      await ctx.step('run', async () => {})
    },
  })

  await runWorkflow(wf, { sessionId: 'ocr-session-1' }, {
    trackerDir: tmp,
    launchFn: () => Promise.resolve({
      page: { bringToFront: async () => {} } as unknown as import('playwright').Page,
      context: { close: async () => {} } as never,
      browser: { close: async () => {} } as never,
      chromiumPid: 777777,
    }),
  })

  const control = openControlDb({ trackerDir: tmp })
  const taskStore = createTaskStore(control)
  const workerStore = createWorkerStore(control)
  const tasks = taskStore.listTasksForWorkflow(wf.config.name)
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].itemId, 'ocr-session-1')
  assert.equal(tasks[0].state, 'done')
  assert.equal(taskStore.listAttemptsForTask(tasks[0].taskId)[0].state, 'done')
  const worker = workerStore.getWorker(`dashboard:${process.pid}`)
  assert.equal(worker?.kind, 'dashboard')
  const browsers = workerStore.listBrowserProcessesForTask({ taskId: tasks[0].taskId })
  assert.equal(browsers.length, 1)
  assert.equal(browsers[0].pid, 777777)
  workerStore.close()
})

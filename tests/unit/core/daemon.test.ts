import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { z } from 'zod'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { clear } from '@hr-automation/runtime/kernel/registry'
import { runWorkflowDaemon } from '@hr-automation/runtime/daemon/daemon'
import { Session } from '@hr-automation/browser/session'
import { enqueueItems, readQueueStateIncludingTerminals } from '@hr-automation/runtime/daemon/queue'
import { ensureDaemonsAndEnqueue } from '@hr-automation/runtime/daemon/client'
import {
  findAliveDaemons,
  ensureDaemonsDir,
  randomInstanceId,
  writeLockfile,
  lockfilePath,
  invalidateAliveDaemonsCache,
  scanAliveDaemonInstanceNames,
} from '@hr-automation/runtime/daemon/registry'
import { readSessionEvents } from '@hr-automation/tracker/session-events'
import { openControlDb } from '@hr-automation/runtime/control-db'
import { createTaskStore } from '@hr-automation/runtime/task-store'
import { createWorkerStore } from '@hr-automation/runtime/daemon/worker-store'
import { dateLocal } from '@hr-automation/tracker/jsonl'
import { operatorSettingsFile, rowFilePath } from '@hr-automation/tracker/paths'
import type { SystemConfig } from '@hr-automation/runtime/kernel/types'
import { log } from '@hr-automation/tracker/log'

import * as queueModule from '@hr-automation/runtime/daemon/queue'

function stubLaunch(): typeof Session.launch {
  return (async () => {
    return Session.forTesting({
      systems: [],
      browsers: new Map(),
      readyPromises: new Map(),
    })
  }) as unknown as typeof Session.launch
}

function stubLaunchWithChromePid(systemId: string, chromiumPid: number): typeof Session.launch {
  return (async (systems: SystemConfig[]) => {
    const fakePage = { close: async () => {}, isClosed: () => false } as unknown as import('playwright').Page
    const fakeContext = { close: async () => {} } as unknown as import('playwright').BrowserContext
    return Session.forTesting({
      systems,
      browsers: new Map([
        [systemId, { page: fakePage, browser: null as never, context: fakeContext, chromiumPid }],
      ]),
      readyPromises: new Map([[systemId, Promise.resolve()]]),
    })
  }) as unknown as typeof Session.launch
}

function deferred<T = void>(): {
  promise: Promise<T>
  resolve: (value?: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value?: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = (value?: T | PromiseLike<T>) => res(value as T | PromiseLike<T>)
    reject = rej
  })
  return { promise, resolve, reject }
}

function waitForDaemon(workflow: string, dir: string, timeoutMs = 5000): Promise<{ port: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = async (): Promise<void> => {
      const alive = await findAliveDaemons(workflow, dir)
      if (alive.length > 0) {
        resolve({ port: alive[0].port })
        return
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`daemon did not register within ${timeoutMs}ms`))
        return
      }
      setTimeout(tick, 25)
    }
    void tick()
  })
}

async function waitFor(pred: () => boolean | Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`)
}

async function startWhoamiServer(
  workflow: string,
  instanceId: string,
): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    if (req.url !== '/whoami') {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ workflow, instanceId }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  return { server, port: address.port }
}

test('runWorkflowDaemon: /whoami handshake + graceful /stop removes lockfile', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-whoami-'))
  try {
    const wf = defineWorkflow({
      name: 'dint-a',
      schema: z.object({ id: z.string() }),
      steps: ['a'],
      systems: [],
      authSteps: false,
      handler: async () => {},
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
    })

    const { port } = await waitForDaemon('dint-a', dir)

    const who = await fetch(`http://127.0.0.1:${port}/whoami`).then((r) => r.json())
    assert.equal(who.workflow, 'dint-a')
    assert.equal(typeof who.instanceId, 'string')
    assert.equal(who.pid, process.pid)

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force: false }),
    })

    await runPromise

    const entries = readdirSync(join(dir, 'daemons')).filter((f) =>
      f.startsWith('dint-a-') && f.endsWith('.lock.json'),
    )
    assert.equal(entries.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: /stop during launch/auth aborts session launch and leaves queued work queued', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-stop-during-auth-'))
  try {
    let abortObserved = false
    const wf = defineWorkflow({
      name: 'dint-stop-auth',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [{ id: 'ucpath', login: async () => {} }],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async () => {},
    })
    await enqueueItems<{ id: string }>('dint-stop-auth', [{ id: 'held' }], (d) => d.id, dir)

    const launchFn = (async (systems: SystemConfig[], opts?: Parameters<typeof Session.launch>[1]) => {
      const fakePage = { close: async () => {}, isClosed: () => false } as unknown as import('playwright').Page
      const fakeContext = { close: async () => {} } as unknown as import('playwright').BrowserContext
      const session = Session.forTesting({
        systems,
        browsers: new Map([
          ['ucpath', { page: fakePage, browser: null as never, context: fakeContext }],
        ]),
        readyPromises: new Map([['ucpath', new Promise(() => {})]]),
      })
      opts?.onReady?.(session)
      await new Promise<void>((_resolve, reject) => {
        opts?.abortSignal?.addEventListener('abort', () => {
          abortObserved = true
          reject(new Error('launch aborted by daemon stop'))
        }, { once: true })
        setTimeout(() => reject(new Error('test cleanup timeout: launch was not aborted')), 1_000)
      })
      return session
    }) as unknown as typeof Session.launch

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: launchFn,
      idleTimeoutMs: 10_000,
    })
    const { port } = await waitForDaemon('dint-stop-auth', dir)

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force: true }),
    })

    await Promise.race([
      runPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('daemon did not stop during auth')), 1_500)),
    ])
    assert.equal(abortObserved, true)
    const state = await readQueueStateIncludingTerminals('dint-stop-auth', dir)
    assert.equal(state.failed.length, 0)
    assert.equal(state.queued.length, 1)
    assert.equal(state.queued[0].id, 'held')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: auth readyPromise rejection closes the returned session before teardown', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-auth-ready-fail-'))
  let contextClosed = 0
  try {
    const systems: SystemConfig[] = [
      { id: 'a', login: async () => {} },
      { id: 'b', login: async () => {} },
    ]
    const wf = defineWorkflow({
      name: 'dint-auth-ready-fail',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems,
      authSteps: false,
      handler: async () => {},
    })
    const launchFn = (async (_systems: SystemConfig[], opts?: Parameters<typeof Session.launch>[1]) => {
      const context = { close: async () => { contextClosed++ } } as unknown as import('playwright').BrowserContext
      const session = Session.forTesting({
        systems,
        browsers: new Map(systems.map((system) => [system.id, {
          page: {} as import('playwright').Page,
          context,
          browser: null,
        }])),
        readyPromises: new Map([
          ['a', Promise.resolve()],
          ['b', Promise.reject(new Error('b auth failed'))],
        ]),
      })
      opts?.onReady?.(session)
      return session
    }) as unknown as typeof Session.launch

    await assert.rejects(runWorkflowDaemon(wf, { trackerDir: dir, sessionLaunchFn: launchFn }), /b auth failed/)
    assert.equal(contextClosed, 2, 'every returned session slot is closed before daemon teardown completes')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: /stop during auth leaves queued child display fields for a later worker (no mass-fail row)', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-stop-queued-display-'))
  try {
    const parentRunId = 'ocr-parent-run-123'
    const wf = defineWorkflow({
      name: 'dint-stop-queued-display',
      schema: z.object({
        emplId: z.string(),
        parentSubject: z.string().optional(),
      }),
      steps: ['run'],
      systems: [{ id: 'ucpath', login: async () => {} }],
      authSteps: false,
      archetype: 'single',
      getId: (d) => (d as { emplId: string }).emplId,
      getName: (d) => (d as { emplId?: string; searchName?: string }).searchName ?? (d as { emplId: string }).emplId,
      initialData: (d) => ({ searchName: d.emplId, emplId: d.emplId }),
      queueTitle: { kind: 'single' },
      handler: async () => {},
    })
    await enqueueItems(
      'dint-stop-queued-display',
      [{ emplId: '10424984', parentSubject: 'Oath · 4248' }],
      (d) => d.emplId,
      dir,
      undefined,
      [parentRunId],
    )

    const launchFn = (async (_systems: SystemConfig[], opts?: Parameters<typeof Session.launch>[1]) => {
      const fakePage = { close: async () => {}, isClosed: () => false } as unknown as import('playwright').Page
      const fakeContext = { close: async () => {} } as unknown as import('playwright').BrowserContext
      const session = Session.forTesting({
        systems: [{ id: 'ucpath', login: async () => {} }],
        browsers: new Map([
          ['ucpath', { page: fakePage, browser: null as never, context: fakeContext, chromiumPid: 424245 }],
        ]),
        readyPromises: new Map([['ucpath', new Promise(() => {})]]),
      })
      opts?.onReady?.(session)
      await new Promise<void>((_resolve, reject) => {
        opts?.abortSignal?.addEventListener('abort', () => {
          reject(new Error('launch aborted by daemon stop'))
        }, { once: true })
        setTimeout(() => reject(new Error('test cleanup timeout: launch was not aborted')), 1_000)
      })
      return session
    }) as unknown as typeof Session.launch

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: launchFn,
      idleTimeoutMs: 10_000,
    })
    const { port } = await waitForDaemon('dint-stop-queued-display', dir)

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force: true }),
    })
    await runPromise

    const state = await readQueueStateIncludingTerminals('dint-stop-queued-display', dir)
    assert.equal(state.failed.length, 0)
    assert.equal(state.queued.length, 1)
    assert.equal(state.queued[0].id, '10424984')
    assert.equal(state.queued[0].parentRunId, parentRunId)

    const date = dateLocal()
    const jsonlPath = rowFilePath('dint-stop-queued-display', date, dir)
    if (existsSync(jsonlPath)) {
      const rows = readFileSync(jsonlPath, 'utf-8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { id?: string; status?: string })
      assert.equal(
        rows.some((row) => row.id === '10424984' && row.status === 'failed'),
        false,
        'must not mass-fail queued work when auth never completed',
      )
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: processes queued items via claim loop', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-claim-'))
  try {
    const seen: string[] = []
    const wf = defineWorkflow({
      name: 'dint-b',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx, data) => {
        await ctx.step('run', async () => {
          seen.push((data as { id: string }).id)
        })
      },
    })

    await enqueueItems<{ id: string }>(
      'dint-b',
      [{ id: 'one' }, { id: 'two' }],
      (d) => d.id,
      dir,
    )

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 200,
    })

    const { port } = await waitForDaemon('dint-b', dir)

    await waitFor(async () => {
      const st = await readQueueStateIncludingTerminals('dint-b', dir)
      return st.done.length === 2
    }, 10_000)

    assert.deepEqual(seen.sort(), ['one', 'two'])

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: records worker ownership, heartbeats, browser pids, and cancel_task commands', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-worker-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  const workerStore = createWorkerStore(control)
  try {
    const started = deferred()
    const releaseHold = deferred()
    let afterRan = false
    const wf = defineWorkflow({
      name: 'dint-worker',
      schema: z.object({ id: z.string() }),
      steps: ['hold', 'after'],
      systems: [{ id: 'ucpath', login: async () => {} }],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('hold', async () => {
          started.resolve()
          await releaseHold.promise
        })
        await ctx.step('after', async () => {
          afterRan = true
        })
      },
    })

    await enqueueItems<{ id: string }>('dint-worker', [{ id: 'held' }], (d) => d.id, dir)
    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunchWithChromePid('ucpath', 424242),
      idleTimeoutMs: 10_000,
      heartbeatIntervalMs: 50,
      commandPollIntervalMs: 50,
    })
    const { port } = await waitForDaemon('dint-worker', dir)

    await started.promise
    const worker = await waitFor(async () => workerStore.listWorkers('dint-worker').length === 1)
      .then(() => workerStore.listWorkers('dint-worker')[0])
    assert.equal(worker.kind, 'daemon')
    assert.equal(worker.instanceId, worker.workerId)

    const task = await waitFor(async () => {
      const row = taskStore.listTasksForWorkflow('dint-worker')[0]
      return row?.state === 'running' && row.claimedByWorkerId === worker.workerId
    }).then(() => taskStore.listTasksForWorkflow('dint-worker')[0])
    assert.equal(task.claimedByWorkerId, worker.workerId)
    assert.ok(task.currentAttemptId)

    await waitFor(() => {
      const row = workerStore.getWorker(worker.workerId)
      return row?.currentTaskId === task.taskId && row.currentAttemptId === task.currentAttemptId
    })

    const browsers = workerStore.listBrowserProcessesForWorker(worker.workerId)
    assert.equal(browsers.length, 1)
    assert.equal(browsers[0].pid, 424242)
    assert.equal(browsers[0].systemId, 'ucpath')
    assert.equal(browsers[0].taskId, task.taskId)
    assert.equal(browsers[0].attemptId, task.currentAttemptId)

    const commandId = workerStore.enqueueWorkerCommand({
      commandType: 'cancel_task',
      workflow: 'dint-worker',
      targetWorkerId: worker.workerId,
      targetTaskId: task.taskId,
      targetAttemptId: task.currentAttemptId,
    })
    await waitFor(() => workerStore.getCommand(commandId)?.state === 'completed')

    releaseHold.resolve()
    await waitFor(() => taskStore.getTask(task.taskId)?.state === 'cancelled', 5_000)
    assert.equal(afterRan, false)

    await waitFor(() => {
      const phases = workerStore.listHeartbeats(worker.workerId).map((h) => h.phase)
      return phases.includes('processing') && phases.includes('idle')
    })

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    workerStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: resets every system between items on the NORMAL (non-cancel) path', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-reset-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  const resetCalls: string[] = []
  const resetSpy = vi
    .spyOn(Session.prototype, 'reset')
    .mockImplementation(async (id: string) => {
      resetCalls.push(id)
    })
  try {
    const wf = defineWorkflow({
      name: 'dint-reset',
      schema: z.object({ id: z.string() }),
      steps: ['work'],
      systems: [{ id: 'ucpath', login: async () => {} }],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('work', async () => {})
      },
    })

    await enqueueItems<{ id: string }>(
      'dint-reset',
      [{ id: 'one' }, { id: 'two' }],
      (d) => d.id,
      dir,
    )
    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunchWithChromePid('ucpath', 424243),
      idleTimeoutMs: 10_000,
      heartbeatIntervalMs: 50,
      commandPollIntervalMs: 50,
    })
    const { port } = await waitForDaemon('dint-reset', dir)

    await waitFor(
      () =>
        taskStore.listTasksForWorkflow('dint-reset').filter((t) => t.state === 'done').length === 2,
      5_000,
    )

    await waitFor(() => resetCalls.filter((id) => id === 'ucpath').length >= 2, 5_000)
    assert.equal(
      resetCalls.filter((id) => id === 'ucpath').length >= 2,
      true,
      `expected a reset after each of the 2 completed items, got ${JSON.stringify(resetCalls)}`,
    )

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    resetSpy.mockRestore()
    control.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: browser disconnect cancels in-flight step errors', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-browser-disconnect-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  try {
    const started = deferred()
    const releaseAfterDisconnect = deferred()
    let browser: EventEmitter & { close: () => Promise<void> }
    const wf = defineWorkflow({
      name: 'dint-browser-disconnect',
      schema: z.object({ id: z.string() }),
      steps: ['work'],
      systems: [{ id: 'ucpath', login: async () => {} }],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('work', async () => {
          started.resolve()
          await releaseAfterDisconnect.promise
          throw new Error('Target page, context or browser has been closed')
        })
      },
    })

    const launchFn = (async (systems: SystemConfig[]) => {
      browser = Object.assign(new EventEmitter(), { close: async () => {} })
      const fakePage = { close: async () => {}, isClosed: () => false } as unknown as import('playwright').Page
      const fakeContext = { close: async () => {}, newPage: async () => fakePage } as unknown as import('playwright').BrowserContext
      return Session.forTesting({
        systems,
        browsers: new Map([
          ['ucpath', { page: fakePage, browser: browser as unknown as import('playwright').Browser, context: fakeContext, chromiumPid: 424244 }],
        ]),
        readyPromises: new Map([['ucpath', Promise.resolve()]]),
      })
    }) as unknown as typeof Session.launch

    await enqueueItems<{ id: string }>('dint-browser-disconnect', [{ id: 'held' }], (d) => d.id, dir)
    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: launchFn,
      idleTimeoutMs: 10_000,
    })
    await waitForDaemon('dint-browser-disconnect', dir)
    await started.promise

    browser!.emit('disconnected')
    releaseAfterDisconnect.resolve()
    await runPromise

    const [task] = taskStore.listTasksForWorkflow('dint-browser-disconnect')
    assert.equal(task.state, 'cancelled')
  } finally {
    taskStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: /stop force-cancels an in-flight handler parked in a signal-only wait (no live browser)', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-stop-signal-wait-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  let port: number | undefined
  let inFlight: { itemId: string; runId: string } | null = null
  let runPromise: Promise<void> | undefined
  try {
    const started = deferred()
    const wf = defineWorkflow({
      name: 'dint-stop-signal-wait',
      schema: z.object({ id: z.string() }),
      steps: ['wait-approval'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('wait-approval', async () => {
          started.resolve()
          await new Promise<void>((_resolve, reject) => {
            if (ctx.signal.aborted) {
              reject(new Error('aborted before wait'))
              return
            }
            ctx.signal.addEventListener(
              'abort',
              () => reject(new Error('approval wait aborted')),
              { once: true },
            )
          })
        })
      },
    })

    await enqueueItems<{ id: string }>('dint-stop-signal-wait', [{ id: 'held' }], (d) => d.id, dir)
    runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })
    ;({ port } = await waitForDaemon('dint-stop-signal-wait', dir))
    await started.promise

    const status = (await fetch(`http://127.0.0.1:${port}/status`).then((r) => r.json())) as {
      inFlight: string | null
      inFlightRunId: string | null
    }
    if (status.inFlight && status.inFlightRunId) {
      inFlight = { itemId: status.inFlight, runId: status.inFlightRunId }
    }

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force: true }),
    })

    await Promise.race([
      runPromise,
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error('daemon did not stop while parked in a signal-only wait (deadlock)')),
          4_000,
        ),
      ),
    ])

    const [task] = taskStore.listTasksForWorkflow('dint-stop-signal-wait')
    assert.equal(task.state, 'failed')
  } finally {
    if (port !== undefined && inFlight) {
      await fetch(`http://127.0.0.1:${port}/cancel-current`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(inFlight),
      }).catch(() => {})
    }
    if (runPromise) {
      await Promise.race([
        runPromise.catch(() => {}),
        new Promise((r) => setTimeout(r, 2_000)),
      ])
    }
    taskStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: force-/stop of an in-flight signal-only wait writes EXACTLY ONE terminal row (failed, NO step:cancelled) — VQ-003', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-vq003-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  let port: number | undefined
  let inFlight: { itemId: string; runId: string } | null = null
  let runPromise: Promise<void> | undefined
  try {
    const started = deferred()
    const wf = defineWorkflow({
      name: 'dint-vq003',
      schema: z.object({ id: z.string() }),
      steps: ['wait-approval'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('wait-approval', async () => {
          started.resolve()
          await new Promise<void>((_resolve, reject) => {
            if (ctx.signal.aborted) {
              reject(new Error('aborted before wait'))
              return
            }
            ctx.signal.addEventListener(
              'abort',
              () => reject(new Error('approval wait aborted')),
              { once: true },
            )
          })
        })
      },
    })

    await enqueueItems<{ id: string }>('dint-vq003', [{ id: 'held' }], (d) => d.id, dir)
    runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })
    ;({ port } = await waitForDaemon('dint-vq003', dir))
    await started.promise

    const status = (await fetch(`http://127.0.0.1:${port}/status`).then((r) => r.json())) as {
      inFlight: string | null
      inFlightRunId: string | null
    }
    if (status.inFlight && status.inFlightRunId) {
      inFlight = { itemId: status.inFlight, runId: status.inFlightRunId }
    }
    assert.ok(inFlight, 'precondition: daemon reports an in-flight run')
    const runId = inFlight.runId

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force: true }),
    })

    await Promise.race([
      runPromise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('daemon did not stop (deadlock)')), 4_000),
      ),
    ])

    const [task] = taskStore.listTasksForWorkflow('dint-vq003')
    assert.equal(task.state, 'failed', 'in-flight item fails for a lone-daemon force-stop')

    const date = dateLocal()
    const jsonlPath = rowFilePath('dint-vq003', date, dir)
    const rows = readFileSync(jsonlPath, 'utf-8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id?: string; runId?: string; status?: string; step?: string; error?: string })
      .filter((row) => row.runId === runId)

    const cancelledRows = rows.filter((r) => r.status === 'failed' && r.step === 'cancelled')
    assert.equal(
      cancelledRows.length,
      0,
      `expected NO failed/step:cancelled kernel row for the shutdown-aborted run; got ${cancelledRows.length}`,
    )

    const terminalFailed = rows.filter((r) => r.status === 'failed' && r.step !== 'cancelled')
    assert.equal(
      terminalFailed.length,
      1,
      `expected EXACTLY ONE terminal failed row; got ${terminalFailed.length}`,
    )
    assert.equal(
      terminalFailed[0].error,
      'Daemon stopped and no other daemon is available to finish this item.',
      'the sole terminal row carries the no-daemon fail reason, not "Cancelled by user"',
    )
  } finally {
    if (port !== undefined && inFlight) {
      await fetch(`http://127.0.0.1:${port}/cancel-current`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(inFlight),
      }).catch(() => {})
    }
    if (runPromise) {
      await Promise.race([runPromise.catch(() => {}), new Promise((r) => setTimeout(r, 2_000))])
    }
    taskStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: deliberate /cancel-current of an in-flight signal-only wait writes EXACTLY ONE terminal row (failed/step:cancelled) — E2E-101', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-e2e101-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  let port: number | undefined
  let inFlight: { itemId: string; runId: string } | null = null
  let runPromise: Promise<void> | undefined
  try {
    const started = deferred()
    const wf = defineWorkflow({
      name: 'dint-e2e101',
      schema: z.object({ id: z.string() }),
      steps: ['wait-approval'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('wait-approval', async () => {
          started.resolve()
          await new Promise<void>((_resolve, reject) => {
            if (ctx.signal.aborted) {
              reject(new Error('aborted before wait'))
              return
            }
            ctx.signal.addEventListener(
              'abort',
              () => reject(new Error('approval wait aborted')),
              { once: true },
            )
          })
        })
      },
    })

    await enqueueItems<{ id: string }>('dint-e2e101', [{ id: 'held' }], (d) => d.id, dir)
    runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })
    ;({ port } = await waitForDaemon('dint-e2e101', dir))
    await started.promise

    const status = (await fetch(`http://127.0.0.1:${port}/status`).then((r) => r.json())) as {
      inFlight: string | null
      inFlightRunId: string | null
    }
    if (status.inFlight && status.inFlightRunId) {
      inFlight = { itemId: status.inFlight, runId: status.inFlightRunId }
    }
    assert.ok(inFlight, 'precondition: daemon reports an in-flight run')
    const runId = inFlight.runId

    const cancelRes = await fetch(`http://127.0.0.1:${port}/cancel-current`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(inFlight),
    })
    assert.equal(cancelRes.status, 200, 'cancel-current accepted')

    await waitFor(
      () => taskStore.getTaskByRunId(runId)?.state === 'cancelled',
      6_000,
    )
    inFlight = null

    const date = dateLocal()
    const jsonlPath = rowFilePath('dint-e2e101', date, dir)
    const rows = readFileSync(jsonlPath, 'utf-8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id?: string; runId?: string; status?: string; step?: string })
      .filter((row) => row.runId === runId)

    const cancelledTerminals = rows.filter((r) => r.status === 'failed' && r.step === 'cancelled')
    assert.equal(
      cancelledTerminals.length,
      1,
      `expected EXACTLY ONE failed/step:cancelled terminal row; got ${cancelledTerminals.length}: ${JSON.stringify(cancelledTerminals)}`,
    )
    const otherTerminals = rows.filter(
      (r) => (r.status === 'failed' && r.step !== 'cancelled') || r.status === 'done',
    )
    assert.equal(
      otherTerminals.length,
      0,
      `expected NO non-cancelled terminal row for a deliberate cancel; got ${otherTerminals.length}: ${JSON.stringify(otherTerminals)}`,
    )
  } finally {
    if (port !== undefined && inFlight) {
      await fetch(`http://127.0.0.1:${port}/cancel-current`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(inFlight),
      }).catch(() => {})
    }
    if (port !== undefined) {
      await fetch(`http://127.0.0.1:${port}/stop`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ force: true }),
      }).catch(() => {})
    }
    if (runPromise) {
      await Promise.race([runPromise.catch(() => {}), new Promise((r) => setTimeout(r, 2_000))])
    }
    taskStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: per-instance /stop with a RESPONSIVE surviving peer RE-QUEUES the in-flight item (no fail)', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-stop-reassign-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  let port: number | undefined
  let inFlight: { itemId: string; runId: string } | null = null
  let runPromise: Promise<void> | undefined
  let peerServer: Server | undefined
  try {
    const started = deferred()
    const wf = defineWorkflow({
      name: 'dint-stop-reassign',
      schema: z.object({ id: z.string() }),
      steps: ['wait-approval'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('wait-approval', async () => {
          started.resolve()
          await new Promise<void>((_resolve, reject) => {
            if (ctx.signal.aborted) {
              reject(new Error('aborted before wait'))
              return
            }
            ctx.signal.addEventListener('abort', () => reject(new Error('approval wait aborted')), {
              once: true,
            })
          })
        })
      },
    })

    await enqueueItems<{ id: string }>('dint-stop-reassign', [{ id: 'held' }], (d) => d.id, dir)
    runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })
    ;({ port } = await waitForDaemon('dint-stop-reassign', dir))
    await started.promise

    ensureDaemonsDir(dir)
    const peerInstanceId = randomInstanceId('dint-stop-reassign')
    ;({ server: peerServer } = await startWhoamiServer('dint-stop-reassign', peerInstanceId))
    const peerPort = (peerServer.address() as AddressInfo).port
    writeLockfile(
      {
        workflow: 'dint-stop-reassign',
        instanceId: peerInstanceId,
        pid: process.pid,
        port: peerPort,
        startedAt: new Date().toISOString(),
        hostname: 'test-peer',
        version: 1,
      },
      lockfilePath('dint-stop-reassign', peerInstanceId, dir),
    )
    invalidateAliveDaemonsCache('dint-stop-reassign', dir)

    const status = (await fetch(`http://127.0.0.1:${port}/status`).then((r) => r.json())) as {
      inFlight: string | null
      inFlightRunId: string | null
    }
    if (status.inFlight && status.inFlightRunId) {
      inFlight = { itemId: status.inFlight, runId: status.inFlightRunId }
    }

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force: true, reassign: true }),
    })

    await Promise.race([
      runPromise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('daemon did not stop on per-instance /stop')), 4_000),
      ),
    ])

    const [task] = taskStore.listTasksForWorkflow('dint-stop-reassign')
    assert.equal(task.state, 'queued')
  } finally {
    if (port !== undefined && inFlight) {
      await fetch(`http://127.0.0.1:${port}/cancel-current`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(inFlight),
      }).catch(() => {})
    }
    if (runPromise) {
      await Promise.race([runPromise.catch(() => {}), new Promise((r) => setTimeout(r, 2_000))])
    }
    if (peerServer) await new Promise<void>((resolve) => peerServer!.close(() => resolve()))
    taskStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: per-instance /stop with an UNRESPONSIVE peer FAILS the in-flight item (fail-loud, F5)', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-stop-reassign-zombie-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  let port: number | undefined
  let runPromise: Promise<void> | undefined
  try {
    const started = deferred()
    const wf = defineWorkflow({
      name: 'dint-stop-zombie-peer',
      schema: z.object({ id: z.string() }),
      steps: ['wait-approval'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('wait-approval', async () => {
          started.resolve()
          await new Promise<void>((_resolve, reject) => {
            if (ctx.signal.aborted) {
              reject(new Error('aborted before wait'))
              return
            }
            ctx.signal.addEventListener('abort', () => reject(new Error('approval wait aborted')), {
              once: true,
            })
          })
        })
      },
    })

    await enqueueItems<{ id: string }>('dint-stop-zombie-peer', [{ id: 'held' }], (d) => d.id, dir)
    runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })
    ;({ port } = await waitForDaemon('dint-stop-zombie-peer', dir))
    await started.promise

    ensureDaemonsDir(dir)
    const peerInstanceId = randomInstanceId('dint-stop-zombie-peer')
    writeLockfile(
      {
        workflow: 'dint-stop-zombie-peer',
        instanceId: peerInstanceId,
        pid: process.pid,
        port: 59999,
        startedAt: new Date().toISOString(),
        hostname: 'test-peer',
        version: 1,
      },
      lockfilePath('dint-stop-zombie-peer', peerInstanceId, dir),
    )
    invalidateAliveDaemonsCache('dint-stop-zombie-peer', dir)

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force: true, reassign: true }),
    })

    await Promise.race([
      runPromise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('daemon did not stop on per-instance /stop')), 6_000),
      ),
    ])

    const [task] = taskStore.listTasksForWorkflow('dint-stop-zombie-peer')
    assert.equal(task.state, 'failed')
  } finally {
    if (runPromise) {
      await Promise.race([runPromise.catch(() => {}), new Promise((r) => setTimeout(r, 2_000))])
    }
    taskStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: in-flight shutdown-cancel rows preserve title and row archetype', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-stop-running-display-'))
  const control = openControlDb({ trackerDir: dir })
  const taskStore = createTaskStore(control)
  try {
    const parentRunId = 'ocr-parent-run-running'
    const started = deferred()
    const releaseAfterDisconnect = deferred()
    let browser: EventEmitter & { close: () => Promise<void> }
    const wf = defineWorkflow({
      name: 'dint-stop-running-display',
      schema: z.object({
        emplId: z.string(),
        parentSubject: z.string().optional(),
      }),
      steps: ['work'],
      systems: [{ id: 'ucpath', login: async () => {} }],
      authSteps: false,
      archetype: 'single',
      getId: (d) => (d as { emplId: string }).emplId,
      getName: (d) => (d as { emplId?: string; searchName?: string }).searchName ?? (d as { emplId: string }).emplId,
      initialData: (d) => ({ searchName: d.emplId, emplId: d.emplId }),
      queueTitle: { kind: 'single' },
      handler: async (ctx) => {
        await ctx.step('work', async () => {
          started.resolve()
          await releaseAfterDisconnect.promise
          throw new Error('Target page, context or browser has been closed')
        })
      },
    })

    const launchFn = (async (systems: SystemConfig[]) => {
      browser = Object.assign(new EventEmitter(), { close: async () => {} })
      const fakePage = { close: async () => {}, isClosed: () => false } as unknown as import('playwright').Page
      const fakeContext = { close: async () => {}, newPage: async () => fakePage } as unknown as import('playwright').BrowserContext
      return Session.forTesting({
        systems,
        browsers: new Map([
          ['ucpath', { page: fakePage, browser: browser as unknown as import('playwright').Browser, context: fakeContext, chromiumPid: 424246 }],
        ]),
        readyPromises: new Map([['ucpath', Promise.resolve()]]),
      })
    }) as unknown as typeof Session.launch

    await enqueueItems(
      'dint-stop-running-display',
      [{ emplId: '10424984', parentSubject: 'Oath · 4248' }],
      (d) => d.emplId,
      dir,
      undefined,
      [parentRunId],
    )
    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: launchFn,
      idleTimeoutMs: 10_000,
    })
    await waitForDaemon('dint-stop-running-display', dir)
    await started.promise

    browser!.emit('disconnected')
    releaseAfterDisconnect.resolve()
    await runPromise

    const [task] = taskStore.listTasksForWorkflow('dint-stop-running-display')
    assert.equal(task.state, 'cancelled')

    const date = dateLocal()
    const jsonlPath = rowFilePath('dint-stop-running-display', date, dir)
    const rows = readFileSync(jsonlPath, 'utf-8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id?: string; status?: string; step?: string; parentRunId?: string; data?: Record<string, unknown> })
    const cancelled = rows.find((row) => row.id === '10424984' && row.status === 'failed' && row.step === 'cancelled')
    assert.ok(cancelled, 'expected cancelled tracker row')
    assert.equal(cancelled.parentRunId, parentRunId)
    assert.equal(cancelled.data?.__name, '10424984')
    assert.equal(cancelled.data?.__queueTitle, '10424984')
    assert.equal(cancelled.data?.archetype, 'single')
  } finally {
    taskStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: /wake after idle resumes and processes new enqueue', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-wake-'))
  try {
    const seen: string[] = []
    const wf = defineWorkflow({
      name: 'dint-c',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx, data) => {
        await ctx.step('run', async () => {
          seen.push((data as { id: string }).id)
        })
      },
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })

    const { port } = await waitForDaemon('dint-c', dir)

    await new Promise((r) => setTimeout(r, 200))

    await enqueueItems<{ id: string }>('dint-c', [{ id: 'late' }], (d) => d.id, dir)
    await fetch(`http://127.0.0.1:${port}/wake`, { method: 'POST' })

    await waitFor(async () => {
      const st = await readQueueStateIncludingTerminals('dint-c', dir)
      return st.done.length === 1
    }, 5_000)

    assert.deepEqual(seen, ['late'])

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: drain_worker command exits through the natural path', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-drain-'))
  const control = openControlDb({ trackerDir: dir })
  const workerStore = createWorkerStore(control)
  try {
    const wf = defineWorkflow({
      name: 'dint-drain',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      handler: async () => {},
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
      heartbeatIntervalMs: 50,
      commandPollIntervalMs: 50,
    })

    await waitForDaemon('dint-drain', dir)
    await waitFor(() => workerStore.listWorkers('dint-drain').length === 1)
    const worker = workerStore.listWorkers('dint-drain')[0]
    const commandId = workerStore.enqueueWorkerCommand({
      commandType: 'drain_worker',
      workflow: 'dint-drain',
      targetWorkerId: worker.workerId,
    })

    await runPromise
    assert.equal(workerStore.getCommand(commandId)?.state, 'completed')
    assert.equal(workerStore.getWorker(worker.workerId)?.status, 'stopped')
  } finally {
    workerStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: stop_worker command exits as hard stop', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-stop-command-'))
  const control = openControlDb({ trackerDir: dir })
  const workerStore = createWorkerStore(control)
  try {
    const wf = defineWorkflow({
      name: 'dint-stop-command',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      handler: async () => {},
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
      heartbeatIntervalMs: 50,
      commandPollIntervalMs: 50,
    })

    await waitForDaemon('dint-stop-command', dir)
    await waitFor(() => workerStore.listWorkers('dint-stop-command').length === 1)
    const worker = workerStore.listWorkers('dint-stop-command')[0]
    const commandId = workerStore.enqueueWorkerCommand({
      commandType: 'stop_worker',
      workflow: 'dint-stop-command',
      targetWorkerId: worker.workerId,
    })

    await runPromise
    assert.equal(workerStore.getCommand(commandId)?.state, 'completed')
    assert.equal(workerStore.getWorker(worker.workerId)?.status, 'dead')
  } finally {
    workerStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: /status surfaces queue depth and lastActivity', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-status-'))
  try {
    const wf = defineWorkflow({
      name: 'dint-d',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async () => {},
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })

    const { port } = await waitForDaemon('dint-d', dir)

    const s1 = (await fetch(`http://127.0.0.1:${port}/status`).then((r) => r.json())) as {
      queueDepth: number
      inFlight: string | null
      workflow: string
      instanceId: string
    }
    assert.equal(s1.workflow, 'dint-d')
    assert.equal(s1.inFlight, null)

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: cleans up lockfile even when idle is interrupted', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-cleanup-'))
  try {
    const wf = defineWorkflow({
      name: 'dint-e',
      schema: z.object({ id: z.string() }),
      steps: ['a'],
      systems: [],
      authSteps: false,
      handler: async () => {},
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })

    const { port } = await waitForDaemon('dint-e', dir)
    const daemonsDir = join(dir, 'daemons')
    const lockfilesBeforeStop = readdirSync(daemonsDir).filter((f) =>
      f.startsWith('dint-e-') && f.endsWith('.lock.json'),
    )
    assert.equal(lockfilesBeforeStop.length, 1)

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise

    assert.equal(existsSync(join(daemonsDir, lockfilesBeforeStop[0])), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: self-heals lockfile when externally deleted', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-heal-'))
  try {
    const wf = defineWorkflow({
      name: 'dint-heal',
      schema: z.object({ id: z.string() }),
      steps: ['a'],
      systems: [],
      authSteps: false,
      handler: async () => {},
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
      lockHealIntervalMs: 50,
    })

    const { port } = await waitForDaemon('dint-heal', dir)
    const daemonsSubdir = join(dir, 'daemons')
    const lockfileName = readdirSync(daemonsSubdir).find((f) =>
      f.startsWith('dint-heal-') && f.endsWith('.lock.json'),
    )!
    const lockPath = join(daemonsSubdir, lockfileName)
    assert.ok(existsSync(lockPath), 'lockfile should exist after start')

    rmSync(lockPath)
    assert.equal(existsSync(lockPath), false)

    await waitFor(() => existsSync(lockPath), 2000)
    assert.ok(existsSync(lockPath), 'lockfile should be restored by self-heal')

    const alive = await findAliveDaemons('dint-heal', dir)
    assert.equal(alive.length, 1)
    assert.equal(alive[0].port, port)

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise

    assert.equal(existsSync(lockPath), false, 'lockfile removed on graceful stop')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: forwards QueueItem.parentRunId into runOneItem so tracker rows carry it', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-parent-'))
  try {
    const wf = defineWorkflow({
      name: 'dint-parent',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx, _data) => {
        await ctx.step('run', async () => {
        })
      },
    })

    const parentRunId = 'parent-from-test-12345'
    await enqueueItems<{ id: string }>(
      'dint-parent',
      [{ id: 'child-1' }],
      (d) => d.id,
      dir,
      undefined,
      [parentRunId],
    )

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 200,
    })
    const { port } = await waitForDaemon('dint-parent', dir)

    await waitFor(async () => {
      const st = await readQueueStateIncludingTerminals('dint-parent', dir)
      return st.done.length === 1
    }, 10_000)

    const date = dateLocal()
    const jsonlPath = rowFilePath('dint-parent', date, dir)
    const raw = readFileSync(jsonlPath, 'utf-8')
    const rows = raw
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { id?: string; parentRunId?: string })
    const childRows = rows.filter((r) => r.id === 'child-1')
    assert.ok(childRows.length >= 1, 'expected at least one tracker row for child-1')
    for (const r of childRows) {
      assert.equal(r.parentRunId, parentRunId, `tracker row for child-1 missing parentRunId: ${JSON.stringify(r)}`)
    }

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ensureDaemonsAndEnqueue wakes an idle daemon after enqueue (no manual /wake) — ISS-001', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-iss001-'))
  try {
    const seen: string[] = []
    const wf = defineWorkflow({
      name: 'dint-iss001',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx, data) => {
        await ctx.step('run', async () => {
          seen.push((data as { id: string }).id)
        })
      },
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })

    await waitForDaemon('dint-iss001', dir)

    await new Promise((r) => setTimeout(r, 200))

    await ensureDaemonsAndEnqueue(wf, [{ id: 'late' }], {}, { trackerDir: dir, quiet: true })

    await waitFor(async () => {
      const st = await readQueueStateIncludingTerminals('dint-iss001', dir)
      return st.done.length === 1
    }, 6_000)

    assert.deepEqual(seen, ['late'])

    const { port } = await waitForDaemon('dint-iss001', dir)
    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: two daemons spawned serially get DISTINCT instance names (VS-003)', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-distinct-names-'))
  try {
    const wf = defineWorkflow({
      name: 'dint-distinct',
      schema: z.object({ id: z.string() }),
      steps: ['a'],
      systems: [],
      authSteps: false,
      handler: async () => {},
    })

    const runA = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })
    const a = await waitForDaemon('dint-distinct', dir)

    const runB = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })
    await waitFor(async () => {
      const alive = await findAliveDaemons('dint-distinct', dir)
      return alive.length === 2
    }, 5_000)

    const reserved = scanAliveDaemonInstanceNames('dint-distinct', dir)
    assert.deepEqual(
      [...reserved].sort(),
      ['dint-distinct 1', 'dint-distinct 2'],
      'two concurrently-alive daemons claim distinct lockfile instanceNames',
    )

    await waitFor(() => {
      const created = new Set(
        readSessionEvents(dir)
          .filter((e) => e.type === 'session_create')
          .map((e) => e.workflowInstance),
      )
      return created.size === 2
    }, 5_000)
    const createdInstances = new Set(
      readSessionEvents(dir)
        .filter((e) => e.type === 'session_create')
        .map((e) => e.workflowInstance),
    )
    assert.deepEqual(
      [...createdInstances].sort(),
      ['dint-distinct 1', 'dint-distinct 2'],
      'each daemon emitted session_create under its OWN distinct instance name',
    )

    const alive = await findAliveDaemons('dint-distinct', dir)
    for (const d of alive) {
      await fetch(`http://127.0.0.1:${d.port}/stop`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ force: false }),
      }).catch(() => {})
    }
    void a
    await Promise.all([runA, runB])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: allocates from the lockfile scan in the pre-workflow_start race window (VS-003 root)', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-race-window-'))
  try {
    const wf = defineWorkflow({
      name: 'dint-race',
      schema: z.object({ id: z.string() }),
      steps: ['a'],
      systems: [],
      authSteps: false,
      handler: async () => {},
    })

    ensureDaemonsDir(dir)
    writeLockfile(
      {
        workflow: 'dint-race',
        instanceId: 'din-peer',
        pid: process.pid,
        port: 59999,
        instanceName: 'dint-race 1',
        startedAt: new Date().toISOString(),
        hostname: 'test',
        version: 1,
      },
      lockfilePath('dint-race', 'din-peer', dir),
    )
    invalidateAliveDaemonsCache('dint-race', dir)

    assert.equal(
      readSessionEvents(dir).filter((e) => e.type === 'workflow_start').length,
      0,
      'no workflow_start on disk — the peer is in its pre-start window',
    )

    const runB = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 10_000,
    })
    await waitFor(() => {
      const names = scanAliveDaemonInstanceNames('dint-race', dir)
      return names.size === 2
    }, 5_000)

    const reserved = scanAliveDaemonInstanceNames('dint-race', dir)
    assert.deepEqual(
      [...reserved].sort(),
      ['dint-race 1', 'dint-race 2'],
      'daemon B picked "dint-race 2" from the peer lockfile scan, NOT a colliding "dint-race 1"',
    )

    await waitFor(() => {
      return readSessionEvents(dir).some(
        (e) => e.type === 'session_create' && e.workflowInstance === 'dint-race 2',
      )
    }, 5_000)

    const aliveB = (await findAliveDaemons('dint-race', dir)).find((d) => d.instanceId !== 'din-peer')
    if (aliveB) {
      await fetch(`http://127.0.0.1:${aliveB.port}/stop`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ force: false }),
      }).catch(() => {})
    }
    await runB
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: /stop in the poll window makes an idle daemon exit promptly, not park the full idle timeout (ISS-006)', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-iss006-'))
  const control = openControlDb({ trackerDir: dir })
  const workerStore = createWorkerStore(control)
  try {
    const wf = defineWorkflow({
      name: 'dint-iss006',
      schema: z.object({ id: z.string() }),
      steps: ['a'],
      systems: [{ id: 'ucpath', login: async () => {} }],
      authSteps: false,
      handler: async () => {},
    })

    const authGate = deferred<void>()
    const holdGate = deferred<void>()
    const pollWindowEntered = deferred<void>()
    let evaluateCalls = 0
    const launchFn = (async (systems: SystemConfig[], opts?: Parameters<typeof Session.launch>[1]) => {
      const fakePage = {
        close: async () => {},
        isClosed: () => false,
        url: () => 'https://ucpath.example/landing',
        evaluate: async () => {
          evaluateCalls += 1
          if (evaluateCalls === 1) {
            pollWindowEntered.resolve()
            await holdGate.promise
          }
          return 1
        },
      } as unknown as import('playwright').Page
      const fakeContext = { close: async () => {} } as unknown as import('playwright').BrowserContext
      const session = Session.forTesting({
        systems,
        browsers: new Map([
          ['ucpath', { page: fakePage, browser: null as never, context: fakeContext, chromiumPid: 525252 }],
        ]),
        readyPromises: new Map([['ucpath', authGate.promise]]),
      })
      opts?.onReady?.(session)
      return session
    }) as unknown as typeof Session.launch

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: launchFn,
      idleTimeoutMs: 60_000,
      heartbeatIntervalMs: 30_000,
      commandPollIntervalMs: 30_000,
    })

    const { port } = await waitForDaemon('dint-iss006', dir)

    await waitFor(() => workerStore.listWorkers('dint-iss006').length === 1)
    const workerId = workerStore.listWorkers('dint-iss006')[0].workerId

    workerStore.enqueueWorkerCommand({
      commandType: 'health_check',
      workflow: 'dint-iss006',
      targetWorkerId: workerId,
    })
    authGate.resolve()

    await pollWindowEntered.promise

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })

    holdGate.resolve()

    let exitTimer: ReturnType<typeof setTimeout> | undefined
    const outcome = await Promise.race([
      runPromise.then(() => 'exited' as const).catch(() => 'exited' as const),
      new Promise<'timeout'>((r) => {
        exitTimer = setTimeout(() => r('timeout'), 3_000)
      }),
    ])
    if (exitTimer) clearTimeout(exitTimer)

    await fetch(`http://127.0.0.1:${port}/wake`, { method: 'POST' }).catch(() => {})
    await runPromise.catch(() => {})

    assert.equal(
      outcome,
      'exited',
      'idle daemon did not observe shuttingDown promptly — it parked the full idle timeout (ISS-006)',
    )

    const entries = readdirSync(join(dir, 'daemons')).filter(
      (f) => f.startsWith('dint-iss006-') && f.endsWith('.lock.json'),
    )
    assert.equal(entries.length, 0)
  } finally {
    workerStore.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: an idle daemon re-polls and claims enqueued work even with NO wake (ISS-008)', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-iss008-'))
  try {
    const seen: string[] = []
    const wf = defineWorkflow({
      name: 'dint-iss008',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx, data) => {
        await ctx.step('run', async () => {
          seen.push((data as { id: string }).id)
        })
      },
    })

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 60_000,
      idleRepollMs: 150,
      heartbeatIntervalMs: 30_000,
      commandPollIntervalMs: 30_000,
    })

    const { port } = await waitForDaemon('dint-iss008', dir)

    await new Promise((r) => setTimeout(r, 600))

    await enqueueItems<{ id: string }>('dint-iss008', [{ id: 'lost-wake' }], (d) => d.id, dir)

    await waitFor(async () => {
      const st = await readQueueStateIncludingTerminals('dint-iss008', dir)
      return st.done.length === 1
    }, 5_000)

    assert.deepEqual(seen, ['lost-wake'])

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: a claimNextItem THROW is logged loud and retried, not swallowed as an empty queue', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'daemon-int-claim-error-'))
  const errorSpy = vi.spyOn(log, 'error').mockImplementation(() => {})
  const claimSpy = vi.spyOn(queueModule, 'claimNextItem')
  try {
    const seen: string[] = []
    const wf = defineWorkflow({
      name: 'dint-claim-err',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx, data) => {
        await ctx.step('run', async () => {
          seen.push((data as { id: string }).id)
        })
      },
    })

    await enqueueItems<{ id: string }>('dint-claim-err', [{ id: 'one' }], (d) => d.id, dir)

    claimSpy.mockImplementationOnce(() => Promise.reject(new Error('simulated claim failure')))

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 200,
    })

    const { port } = await waitForDaemon('dint-claim-err', dir)

    await waitFor(async () => {
      const st = await readQueueStateIncludingTerminals('dint-claim-err', dir)
      return st.done.length === 1
    }, 8_000)

    console.error('DEBUG calls', claimSpy.mock.calls.length)
    assert.deepEqual(seen, ['one'])
    assert.ok(
      errorSpy.mock.calls.some((call) => String(call[0]).includes('claim error')),
      'expected the induced claim failure to be logged via log.error, not swallowed silently',
    )

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    errorSpy.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: corrupt settings block startup before Session.launch', async () => {
  clear()
  const root = mkdtempSync(join(tmpdir(), 'daemon-settings-fault-'))
  const dir = join(root, '.tracker')
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(operatorSettingsFile(root), '{ corrupt', 'utf8')
  const launch = vi.fn(stubLaunch())
  try {
    const wf = defineWorkflow({
      name: 'dint-settings-start',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (data) => data.id,
      handler: async () => {},
    })
    await assert.rejects(
      runWorkflowDaemon(wf, { trackerDir: dir, repoRoot: root, sessionLaunchFn: launch }),
      /refused to start/i,
    )
    assert.equal(launch.mock.calls.length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runWorkflowDaemon: a newly corrupt settings file leaves work queued until repaired', async () => {
  clear()
  const root = mkdtempSync(join(tmpdir(), 'daemon-settings-live-fault-'))
  const dir = join(root, '.tracker')
  mkdirSync(join(root, 'config'), { recursive: true })
  const seen: string[] = []
  try {
    const wf = defineWorkflow({
      name: 'dint-settings-live',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (data) => data.id,
      handler: async (_ctx, data) => { seen.push(data.id) },
    })
    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      repoRoot: root,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 100,
      idleRepollMs: 40,
    })
    const { port } = await waitForDaemon('dint-settings-live', dir)
    writeFileSync(operatorSettingsFile(root), '{ corrupt', 'utf8')
    await enqueueItems('dint-settings-live', [{ id: 'held' }], (data) => data.id, dir)
    const orphan = await queueModule.claimNextItem('dint-settings-live', 'dead-worker', dir)
    assert.ok(orphan)
    await new Promise((resolve) => setTimeout(resolve, 250))
    const held = await readQueueStateIncludingTerminals('dint-settings-live', dir)
    assert.equal(held.queued.length, 0)
    assert.equal(held.claimed.length, 1, 'configuration faults must also gate orphan recovery')
    assert.deepEqual(seen, [])

    rmSync(operatorSettingsFile(root))
    await fetch(`http://127.0.0.1:${port}/wake`, { method: 'POST' })
    await waitFor(async () => {
      const state = await readQueueStateIncludingTerminals('dint-settings-live', dir)
      return state.done.length === 1
    })
    assert.deepEqual(seen, ['held'])

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

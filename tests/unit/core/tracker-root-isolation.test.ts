import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { z } from 'zod'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { clear } from '@hr-automation/runtime/kernel/registry'
import { runWorkflowDaemon } from '@hr-automation/runtime/daemon/daemon'
import { Session } from '@hr-automation/browser/session'
import {
  enqueueItems,
  readQueueStateIncludingTerminals,
} from '@hr-automation/runtime/daemon/queue'
import { findAliveDaemons } from '@hr-automation/runtime/daemon/registry'
import { closeStateDbForTests } from '@hr-automation/tracker/state/db'
import { rowsDir, screenshotsDir } from '@hr-automation/tracker/paths'
import type { SystemConfig } from '@hr-automation/runtime/kernel/types'

function stubLaunch(): typeof Session.launch {
  return (async () =>
    Session.forTesting({
      systems: [],
      browsers: new Map(),
      readyPromises: new Map(),
    })) as unknown as typeof Session.launch
}

function waitForDaemon(
  workflow: string,
  dir: string,
  timeoutMs = 5000,
): Promise<{ port: number }> {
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

async function waitFor(
  pred: () => boolean | Promise<boolean>,
  timeoutMs = 10_000,
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`)
}

const REAL_TRACKER_DIR = '.tracker'

function snapshotRealTracker(): string[] | null {
  if (!existsSync(REAL_TRACKER_DIR)) return null
  return readdirSync(REAL_TRACKER_DIR).sort()
}

test('daemon run at a temp trackerDir lands entirely there + leaves .tracker untouched', async () => {
  clear()
  const dir = mkdtempSync(join(tmpdir(), 'tracker-root-iso-'))
  const before = snapshotRealTracker()

  let ran = false
  try {
    const wf = defineWorkflow({
      name: 'troot-iso',
      schema: z.object({ id: z.string() }),
      steps: ['run'],
      systems: [],
      authSteps: false,
      getId: (d) => (d as { id: string }).id,
      handler: async (ctx) => {
        await ctx.step('run', async () => {
          ran = true
        })
      },
    })

    await enqueueItems<{ id: string }>(
      'troot-iso',
      [{ id: 'only' }],
      (d) => d.id,
      dir,
    )

    const runPromise = runWorkflowDaemon(wf, {
      trackerDir: dir,
      sessionLaunchFn: stubLaunch(),
      idleTimeoutMs: 200,
      heartbeatIntervalMs: 50,
      lockHealIntervalMs: 100,
    })

    const { port } = await waitForDaemon('troot-iso', dir)

    await waitFor(async () => {
      const st = await readQueueStateIncludingTerminals('troot-iso', dir)
      return st.done.length === 1
    })

    assert.equal(ran, true, 'handler step executed')

    await fetch(`http://127.0.0.1:${port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    await runPromise

    const rowsForWf = readdirSync(rowsDir(dir)).filter((f) =>
      f.startsWith('troot-iso-'),
    )
    assert.equal(rowsForWf.length >= 1, true, 'rows/ has a troot-iso row file')
    assert.equal(existsSync(join(dir, 'state.db')), true, 'state.db at temp root')
    assert.equal(existsSync(join(dir, 'daemons')), true, 'daemons/ at temp root')
    assert.equal(
      readdirSync(join(dir, 'daemons')).length > 0,
      true,
      'daemons/ has artifacts',
    )

    const after = snapshotRealTracker()
    assert.deepEqual(
      after,
      before,
      'real .tracker/ top-level listing must be identical before/after the isolated run',
    )
  } finally {
    closeStateDbForTests(dir)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Session.launch({ screenshotDir }) routes screenshots to the given dir, not PATHS.screenshotDir', async () => {
  const shotDir = mkdtempSync(join(tmpdir(), 'launch-shots-'))
  try {
    const mkPage = () =>
      ({
        isClosed: () => false,
        bringToFront: async () => undefined,
        evaluate: async (_fn: unknown) => undefined,
        waitForTimeout: async (_ms: number) => undefined,
        screenshot: async (_opts: { path: string }) => undefined,
      }) as unknown as import('playwright').Page

    const systems: SystemConfig[] = [{ id: 'ucpath', login: async () => {} }]

    const session = await Session.launch(systems, {
      screenshotDir: shotDir,
      launchFn: async ({ system }) => ({
        page: mkPage(),
        browser: null as never,
        context: null as never,
      }),
    })

    const paths = await session.screenshotAll('iso-prefix')
    assert.equal(paths.length, 1, 'one open page → one screenshot path')
    assert.equal(
      paths[0].startsWith(`${shotDir}${sep}`),
      true,
      `screenshot path ${paths[0]} must sit under the launch-supplied dir`,
    )
    const { PATHS } = await import('@hr-automation/services/config')
    assert.equal(
      paths[0].startsWith(`${PATHS.screenshotDir}/`),
      false,
      'screenshot must NOT land under PATHS.screenshotDir',
    )
  } finally {
    rmSync(shotDir, { recursive: true, force: true })
  }
})

test('HRAUTO_TRACKER_DIR steers PATHS.trackerDir/screenshotDir; unset → .tracker', async () => {
  const root = '/tmp/hrauto-iso-root'
  const prev = process.env.HRAUTO_TRACKER_DIR
  try {
    vi.resetModules()
    process.env.HRAUTO_TRACKER_DIR = root
    const setMod = await import('@hr-automation/services/config')
    assert.equal(setMod.PATHS.trackerDir, root, 'PATHS.trackerDir follows env')
    assert.equal(
      setMod.PATHS.screenshotDir,
      screenshotsDir(root),
      'PATHS.screenshotDir derives from the env root',
    )

    vi.resetModules()
    delete process.env.HRAUTO_TRACKER_DIR
    const unsetMod = await import('@hr-automation/services/config')
    assert.equal(unsetMod.PATHS.trackerDir, '.tracker', 'unset → .tracker')
    assert.equal(
      unsetMod.PATHS.screenshotDir,
      screenshotsDir('.tracker'),
      'unset → .tracker/screenshots',
    )
  } finally {
    if (prev === undefined) delete process.env.HRAUTO_TRACKER_DIR
    else process.env.HRAUTO_TRACKER_DIR = prev
    vi.resetModules()
  }
})

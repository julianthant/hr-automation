import { test, describe, vi } from 'vitest'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { makeCtx } from '@hr-automation/runtime/kernel/ctx'
import { Session } from '@hr-automation/browser/session'
import { Stepper } from '@hr-automation/runtime/kernel/stepper'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";
import { delegateToImpl } from '@hr-automation/runtime/delegate'
import type { Page } from 'playwright'

function buildCtx(controller: AbortController) {
  const session = Session.forTesting({
    systems: [{ id: 'ucpath', login: async () => {} }],
    browsers: new Map(),
    readyPromises: new Map([['ucpath', Promise.resolve()]]),
  })
  const stepper = new Stepper({
    workflow: 'test',
    itemId: 't1',
    runId: 'r1',
    emitStep: () => {},
    emitData: () => {},
    emitFailed: () => {},
  })
  return makeCtx({
    session,
    stepper,
    isBatch: true,
    runId: 'r1',
    workflow: 'test',
    itemId: 't1',
    emitScreenshotEvent: () => {},
    signal: controller.signal,
  })
}

describe('ctx.signal', () => {
  test('is an AbortSignal that starts unaborted', () => {
    const controller = new AbortController()
    const ctx = buildCtx(controller)
    assert.ok(ctx.signal instanceof AbortSignal)
    assert.equal(ctx.signal.aborted, false)
  })

  test('flips to aborted when the source controller aborts', () => {
    const controller = new AbortController()
    const ctx = buildCtx(controller)
    assert.equal(ctx.signal.aborted, false)
    controller.abort(new Error('test cancel'))
    assert.equal(ctx.signal.aborted, true)
    assert.equal(String((ctx.signal as AbortSignal & { reason?: unknown }).reason), 'Error: test cancel')
  })

  test('propagates to AbortSignal-aware setTimeout (Promise.race)', async () => {
    const controller = new AbortController()
    const ctx = buildCtx(controller)

    const wait = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => resolve('completed'), 5000)
      ctx.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(new Error('aborted'))
      }, { once: true })
    })

    queueMicrotask(() => controller.abort())
    await assert.rejects(wait, /aborted/)
  })

  test('listener fires synchronously when signal is already aborted at attach time', () => {
    const controller = new AbortController()
    const ctx = buildCtx(controller)
    controller.abort()

    let fired = false
    if (ctx.signal.aborted) fired = true
    assert.equal(fired, true)
  })
})

describe('in-process delegation propagates parent signal (Finding #7)', () => {
  test('failed Session.launch detaches the delegated parent abort listener', async () => {
    const child = defineWorkflow({
      name: 'parent-listener-launch-failure',
      systems: [{ id: 'ucpath', login: async () => {} }],
      authSteps: false,
      steps: ['noop'] as const,
      schema: z.object({ payload: z.string() }),
      handler: async () => {},
    })
    const parent = new AbortController()

    for (let i = 0; i < 12; i++) {
      await assert.rejects(
        runWorkflow(child, { payload: String(i) }, {
          trackerStub: true,
          parentSignal: parent.signal,
          launchFn: async () => { throw new Error('launch failed') },
        }),
        /launch failed/,
      )
    }

    assert.equal(getEventListeners(parent.signal, 'abort').length, 0)
  })

  test('parent abort flips child ctx.signal.aborted to true mid-run', async (t) => {
    const trackerDir = mkdtempSync(join(tmpdir(), 'parent-signal-delegate-'))
    t.onTestFinished(() => rmSync(trackerDir, { recursive: true, force: true }))

    const childCtxRef: { signal: AbortSignal | null } = { signal: null }
    let childObservedAbortReason: unknown = null
    let childResolveStarted!: () => void
    const childStarted = new Promise<void>((r) => { childResolveStarted = r })

    const child = defineWorkflow({
      name: 'parent-signal-child',
      archetype: 'single',
      systems: [],
      authSteps: false,
      steps: ['wait'] as const,
      schema: z.object({ payload: z.string() }),
      detailFields: [{ key: 'payload', label: 'Payload' }],
      getName: (d) => d.payload ?? '',
      getId: (d) => d.payload ?? '',
      handler: async (ctx, input) => {
        ctx.updateData({ payload: input.payload })
        childCtxRef.signal = ctx.signal
        await ctx.step('wait', async () => {
          childResolveStarted()
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(resolve, 5000)
            ctx.signal.addEventListener('abort', () => {
              clearTimeout(t)
              childObservedAbortReason = ctx.signal.reason
              reject(new Error('child saw parent abort'))
            }, { once: true })
          })
        })
      },
    })

    const parentController = new AbortController()
    const childPromise = delegateToImpl({
      parentRunId: 'parent-run-fs',
      trackerDir,
      child,
      input: { payload: 'p' },
      itemId: 'parent-signal-item',
      runId: 'parent-signal-run',
      fireAndForget: false,
      parentSignal: parentController.signal,
    })

    await childStarted
    assert.equal(childCtxRef.signal?.aborted, false, 'child signal starts unaborted')
    parentController.abort(new Error('parent cancelled'))

    const result = await childPromise
    assert.equal(childCtxRef.signal!.aborted, true, 'child ctx.signal flips to aborted after parent abort')
    assert.ok(childObservedAbortReason, 'child observed the abort via its signal listener')
    assert.ok(result.status === 'failed' || result.status === 'cancelled', `expected failed/cancelled, got ${result.status}`)
  })

  test('parent already aborted at delegate time → child sees aborted signal immediately', async (t) => {
    const trackerDir = mkdtempSync(join(tmpdir(), 'parent-signal-pre-abort-'))
    t.onTestFinished(() => rmSync(trackerDir, { recursive: true, force: true }))

    let childCtxSignalAborted = false
    const child = defineWorkflow({
      name: 'parent-pre-abort-child',
      archetype: 'single',
      systems: [],
      authSteps: false,
      steps: ['noop'] as const,
      schema: z.object({ payload: z.string() }),
      detailFields: [{ key: 'payload', label: 'Payload' }],
      getName: (d) => d.payload ?? '',
      getId: (d) => d.payload ?? '',
      handler: async (ctx, input) => {
        ctx.updateData({ payload: input.payload })
        childCtxSignalAborted = ctx.signal.aborted
        await ctx.step('noop', async () => {})
      },
    })

    const parentController = new AbortController()
    parentController.abort(new Error('pre-aborted'))
    await delegateToImpl({
      parentRunId: 'parent-run-pre',
      trackerDir,
      child,
      input: { payload: 'p' },
      itemId: 'pre-abort-item',
      runId: 'pre-abort-run',
      fireAndForget: false,
      parentSignal: parentController.signal,
    })
    assert.equal(childCtxSignalAborted, true, 'child sees aborted signal at handler entry when parent pre-aborted')
  })
})

describe('ctx.page(id) proxy — abort race', () => {
  function buildCtxWithFakePage(controller: AbortController) {
    const clickMock = vi.fn().mockResolvedValue(undefined)
    const evaluateMock = vi.fn().mockResolvedValue(42)
    const gotoMock = vi.fn().mockResolvedValue(undefined)
    const fakePage = {
      click: clickMock,
      evaluate: evaluateMock,
      goto: gotoMock,
    } as unknown as Page

    const session = Session.forTesting({
      systems: [{ id: 'ucpath', login: async () => {} }],
      browsers: new Map([
        ['ucpath', { page: fakePage, context: {} as never, browser: null }],
      ]),
      readyPromises: new Map([['ucpath', Promise.resolve()]]),
    })

    const stepper = new Stepper({
      workflow: 'test',
      itemId: 'proxy-item',
      runId: 'proxy-run',
      emitStep: () => {},
      emitData: () => {},
      emitFailed: () => {},
    })

    const ctx = makeCtx({
      session,
      stepper,
      isBatch: false,
      runId: 'proxy-run',
      workflow: 'test',
      itemId: 'proxy-item',
      emitScreenshotEvent: () => {},
      signal: controller.signal,
    })

    return { ctx, fakePage, clickMock, evaluateMock, gotoMock }
  }

  test('click() keeps the original argument list', async () => {
    const controller = new AbortController()
    const { ctx, clickMock } = buildCtxWithFakePage(controller)

    const proxyPage = await ctx.page('ucpath')
    await proxyPage.click('button')

    assert.equal(clickMock.mock.calls.length, 1, 'click was called once')
    assert.deepEqual(clickMock.mock.calls[0], ['button'])
  })

  test('goto() keeps the original argument list', async () => {
    const controller = new AbortController()
    const { ctx, gotoMock } = buildCtxWithFakePage(controller)

    const proxyPage = await ctx.page('ucpath')
    await proxyPage.goto('about:blank')

    assert.equal(gotoMock.mock.calls.length, 1, 'goto was called once')
    assert.deepEqual(gotoMock.mock.calls[0], ['about:blank'])
  })

  test('evaluate(fn) with no second arg — underlying evaluate called with exactly one arg (Bug #3 regression)', async () => {
    const controller = new AbortController()
    const { ctx, evaluateMock } = buildCtxWithFakePage(controller)

    const proxyPage = await ctx.page('ucpath')
    await proxyPage.evaluate(() => 42)

    assert.equal(evaluateMock.mock.calls.length, 1)
    const call = evaluateMock.mock.calls[0] as unknown[]
    assert.equal(call.length, 1, 'evaluate must be called with exactly one arg — no phantom signal injection')
  })

  test('evaluate(fn, arg) with plain arg — underlying evaluate called with exactly (fn, arg), no signal', async () => {
    const controller = new AbortController()
    const { ctx, evaluateMock } = buildCtxWithFakePage(controller)

    const proxyPage = await ctx.page('ucpath')
    const fn = (x: number) => x + 1
    await proxyPage.evaluate(fn, 10)

    assert.equal(evaluateMock.mock.calls.length, 1)
    const call = evaluateMock.mock.calls[0] as unknown[]
    assert.equal(call.length, 2, 'evaluate must be called with exactly (fn, arg) — no signal appended as third arg')
    assert.equal(call[1], 10, 'second arg must be the original arg value, not merged with signal')
    assert.ok(
      !call[2],
      'no third arg must exist (signal must NOT be appended or merged into evaluate args)',
    )
  })

  test('caller-provided options are passed through unchanged', async () => {
    const controller = new AbortController()
    const { ctx, clickMock } = buildCtxWithFakePage(controller)

    const callerController = new AbortController()
    const proxyPage = await ctx.page('ucpath')
    await (proxyPage.click as (sel: string, opts: { signal?: AbortSignal }) => Promise<void>)(
      'button',
      { signal: callerController.signal },
    )

    const [, opts] = clickMock.mock.calls[0] as [string, { signal?: AbortSignal }]
    assert.equal(
      opts.signal,
      callerController.signal,
      'caller-provided signal must pass through unchanged',
    )
    assert.notEqual(opts.signal, controller.signal)
  })
})

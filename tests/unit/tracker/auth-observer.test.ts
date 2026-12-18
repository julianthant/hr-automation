import { test } from 'vitest'
import assert from 'node:assert/strict'
import { makeAuthObserver } from '@hr-automation/runtime/auth-observer'

function collect<T>() {
  const events: T[] = []
  return { emit: (e: T) => { events.push(e) }, events }
}

test('onAuthStart emits step-start with auth:<id> name', () => {
  const c = collect<string>()
  const obs = makeAuthObserver({ emitStep: c.emit, emitFailed: () => {}, screenshot: async () => assert.fail('unexpected screenshot') })
  obs.onAuthStart?.('kuali', 'b1')
  assert.equal(c.events.length, 1)
  assert.equal(c.events[0], 'auth:kuali')
})

test('onAuthComplete emits step-start again so downstream consumers see completion transition', () => {
  const c = collect<string>()
  const obs = makeAuthObserver({ emitStep: c.emit, emitFailed: () => {}, screenshot: async () => assert.fail('unexpected screenshot') })
  obs.onAuthStart?.('kuali', 'b1')
  obs.onAuthComplete?.('kuali', 'b1')
  assert.deepEqual(c.events, ['auth:kuali', 'auth:kuali'])
})

test('onAuthFailed emits emitFailed and triggers screenshot', async () => {
  let failedArgs: [string, string] | null = null
  const shots: Array<{ kind: string; label: string }> = []
  const obs = makeAuthObserver({
    emitStep: () => {},
    emitFailed: (step, err) => { failedArgs = [step, err] },
    screenshot: async (opts) => {
      shots.push(opts)
      return { kind: 'error', label: 'auth:kuali', step: null, ts: 0, files: [] }
    },
  })
  await Promise.resolve(obs.onAuthFailed?.('kuali', 'b1'))
  assert.ok(failedArgs)
  assert.equal(failedArgs?.[0], 'auth:kuali')
  assert.equal(shots.length, 1)
  assert.equal(shots[0].kind, 'error')
  assert.equal(shots[0].label, 'auth:kuali')
})

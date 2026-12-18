import type { Locator } from 'playwright'
import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { fillWithVerify } from '@hr-automation/systems/kuali/navigate'

function makeLocator(behavior: 'ok' | 'drop-once' | 'always-drop') {
  let state = ''
  const calls = { fill: 0, clear: 0, type: 0, inputValue: 0 }
  const locator = vi.fn<() => Locator>()
  vi.mocked(locator, { partial: true }).mockReturnValue({
    async fill(v: string) {
      calls.fill++
      if (behavior === 'ok') state = v
      if (behavior === 'drop-once' && calls.fill === 1) state = ''
      if (behavior === 'drop-once' && calls.fill >= 2) state = v
      if (behavior === 'always-drop') state = ''
    },
    async clear() { calls.clear++; state = '' },
    async pressSequentially(v: string) { calls.type++; if (behavior !== 'always-drop') state = v },
    async inputValue() { calls.inputValue++; return state },
  })
  return { locator: locator(), calls }
}

test('fast path — no retry when fill succeeds', async () => {
  const loc = makeLocator('ok')
  await fillWithVerify(loc.locator, 'T001', 'txn#')
  assert.equal(loc.calls.fill, 1)
  assert.equal(loc.calls.type, 0)
})

test('retries with type() when fill silently drops', async () => {
  const loc = makeLocator('drop-once')
  await fillWithVerify(loc.locator, 'T001', 'txn#')
  assert.equal(loc.calls.fill, 1)
  assert.equal(loc.calls.clear, 1)
  assert.equal(loc.calls.type, 1)
})

test('throws when both fill and type() fail', async () => {
  const loc = makeLocator('always-drop')
  await assert.rejects(() => fillWithVerify(loc.locator, 'T001', 'txn#'))
})

import { test } from 'vitest'
import assert from 'node:assert/strict'
import { separationsWorkflow } from '@hr-automation/workflows/separations/workflow'
import { getByName } from '@hr-automation/runtime/kernel/registry'

test('separations effective step list is auth:<systems> + work steps', () => {
  const meta = getByName('separations')
  assert.ok(meta, 'separations workflow must be registered')
  assert.deepEqual(meta.steps, [
    'auth:kuali',
    'auth:new-kronos',
    'auth:ucpath',
    'kuali-extraction',
    'identity-check',
    'ucpath-job-summary',
    'kronos-search',
    'transaction-check',
    'ucpath-transaction',
    'kuali-finalization',
  ])
})

test('separations declared steps tuple no longer contains launching or authenticating', () => {
  const declared = separationsWorkflow.config.steps
  assert.ok(!declared.includes('launching' as never), 'declared tuple should not contain launching')
  assert.ok(
    !declared.includes('authenticating' as never),
    'declared tuple should not contain authenticating',
  )
})

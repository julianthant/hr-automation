import { parseTrackerRow } from '../../_utils/observed-events.js'
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withTrackedWorkflow } from '@hr-automation/runtime/tracked-workflow'
import { dateLocal } from '@hr-automation/tracker/jsonl'
import { readSessionEvents } from '@hr-automation/tracker/session-events'
import { rowFilePath } from '@hr-automation/tracker/paths'

const TMP = () => mkdtempSync(join(tmpdir(), 'hrauto-preassigned-instance-'))

test('withTrackedWorkflow: preAssignedInstance skips workflow_start/end and stamps data.instance', async () => {
  const dir = TMP()
  await withTrackedWorkflow(
    'test-wf',
    'item-1',
    async (_setStep, _updateData) => {
    },
    { dir, preAssignedInstance: 'Pool 1', preAssignedRunId: 'run-1' },
  )

  const events = readSessionEvents(dir)
  const starts = events.filter((e) => e.type === 'workflow_start')
  const ends = events.filter((e) => e.type === 'workflow_end')
  assert.equal(starts.length, 0, 'no workflow_start emitted under preAssignedInstance')
  assert.equal(ends.length, 0, 'no workflow_end emitted under preAssignedInstance')

  const today = dateLocal()
  const entries = readFileSync(rowFilePath('test-wf', today, dir), 'utf8')
    .trim().split('\n').filter(Boolean)
    .map(parseTrackerRow)
  const done = entries.find((e) => e.status === 'done')
  assert.ok(done, 'emitted done tracker entry')
  assert.equal(done.data?.instance, 'Pool 1', 'data.instance reuses preAssignedInstance')
})

test('withTrackedWorkflow: preAssignedInstance also skips emitWorkflowEnd on error path', async () => {
  const dir = TMP()
  let caught: unknown
  try {
    await withTrackedWorkflow(
      'test-wf-err',
      'item-err',
      async () => {
        throw new Error('boom')
      },
      { dir, preAssignedInstance: 'Pool 1', preAssignedRunId: 'run-err' },
    )
  } catch (e) {
    caught = e
  }
  assert.ok(caught, 'error rethrown')

  const events = readSessionEvents(dir)
  const ends = events.filter((e) => e.type === 'workflow_end')
  assert.equal(ends.length, 0, 'no workflow_end emitted under preAssignedInstance on error')
})

test('withTrackedWorkflow: without preAssignedInstance, still emits workflow_start/end (unchanged)', async () => {
  const dir = TMP()
  await withTrackedWorkflow(
    'test-wf-legacy',
    'item-legacy',
    async () => {
    },
    { dir, preAssignedRunId: 'run-legacy' },
  )

  const events = readSessionEvents(dir)
  const starts = events.filter((e) => e.type === 'workflow_start')
  const ends = events.filter((e) => e.type === 'workflow_end')
  assert.equal(starts.length, 1, 'legacy path still emits one start')
  assert.equal(ends.length, 1, 'legacy path still emits one end')
})

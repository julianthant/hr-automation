import { z } from 'zod'
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { emitScreenshotEvent } from '@hr-automation/tracker/jsonl'
import { readSessionEvents } from '@hr-automation/tracker/session-events'

test('emitScreenshotEvent appends a screenshot record to a dated sessions file', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'scr-evt-'))
  emitScreenshotEvent({
    type: 'screenshot', runId: 'run-1', ts: 1776712000000,
    timestamp: new Date(1776712000000).toISOString(),
    kind: 'form', label: 'kuali-saved', step: 'kuali-finalization',
    files: [{ system: 'kuali', path: '/tmp/a.png' }],
  }, { dir: tmp })
  const events = readSessionEvents(tmp)
  const screenshotEvents = events.filter((e) => e.type === 'screenshot')
  assert.equal(screenshotEvents.length, 1)
  const parsed = z.object({ type: z.string(), label: z.string(), files: z.array(z.unknown()) }).parse(screenshotEvents[0])
  assert.equal(parsed.type, 'screenshot')
  assert.equal(parsed.label, 'kuali-saved')
  assert.equal(parsed.files.length, 1)
})

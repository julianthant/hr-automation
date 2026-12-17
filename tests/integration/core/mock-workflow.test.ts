import { test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runWorkflow } from "@hr-automation/runtime/kernel/workflow";

test('integration: mock workflow with 2 systems runs end-to-end', async (t) => {
  const trackerDir = mkdtempSync(join(tmpdir(), 'mock-workflow-'))
  t.onTestFinished(() => rmSync(trackerDir, { recursive: true, force: true }))
  const events: string[] = []

  const wf = defineWorkflow({
    name: 'mock-e2e',
    systems: [
      { id: 'sysA', login: async () => { events.push('login-A') } },
      { id: 'sysB', login: async () => { events.push('login-B') } },
    ],
    steps: ['extract', 'submit'] as const,
    schema: z.object({ name: z.string() }),
    detailFields: ['name'],
    handler: async (ctx, data) => {
      await ctx.step('extract', async () => {
        ctx.updateData({ extractedAt: 'now' })
        events.push(`extract:${data.name}`)
      })
      await ctx.step('submit', async () => {
        const pageA = await ctx.page('sysA')
        const pageB = await ctx.page('sysB')
        events.push(`submit:${!!pageA}:${!!pageB}`)
      })
    },
  })

  const fakeSlot = () => ({
    page: { isClosed: () => false, close: async () => {}, bringToFront: async () => {} } as unknown as import('playwright').Page,
    context: { close: async () => {} } as never,
    browser: { close: async () => {} } as never,
  })

  await runWorkflow(
    wf,
    { name: 'Alice' },
    { launchFn: () => Promise.resolve(fakeSlot()), trackerStub: true, trackerDir },
  )

  // With parallel-staggered auth, Session.launch returns once readyPromises
  // are registered (not when logins complete), so the handler can start
  // running before either login finishes. Auth only gates the handler when
  // it calls `ctx.page(id)`. By the time `submit:true:true` is pushed, both
  // `ctx.page` calls have resolved — so both logins must have completed.
  assert.ok(events.indexOf('login-A') < events.indexOf('submit:true:true'))
  assert.ok(events.indexOf('login-B') < events.indexOf('submit:true:true'))
  assert.ok(events.includes('extract:Alice'))
  assert.ok(events.includes('submit:true:true'))
})

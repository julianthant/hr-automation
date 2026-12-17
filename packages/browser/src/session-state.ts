import type { Page, Browser, BrowserContext } from 'playwright'
import type { SystemConfig } from '@hr-automation/runtime/kernel/types'

export interface SystemSlot {
  page: Page
  browser: Browser | null
  context: BrowserContext
  chromiumPid?: number
}

export interface SessionState {
  systems: SystemConfig[]
  browsers: Map<string, SystemSlot>
  readyPromises: Map<string, Promise<void>>
  screenshotDir?: string
}

export async function closeSystemSlot(slot: SystemSlot): Promise<void> {
  const errors: unknown[] = []
  try {
    await slot.context.close()
  } catch (err) {
    errors.push(err)
  }
  if (slot.browser) {
    try {
      await slot.browser.close()
    } catch (err) {
      errors.push(err)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'multiple browser handles failed to close')
}

// Callsign lookup links (#297, docs/ux.md "Callsign lookup links"): an icon
// on the Now card and in Activity's Latest per station, words in a call's
// detail sheet; off in the display settings removes them all. Nothing is
// requested from the lookup site until a link is opened.
import { expect, test, type Page } from '@playwright/test'
import { ACTIVITY_ROWS, waitForActivity, waitForCalls } from './lib/browser.ts'
import { issue, TARGETS } from './targets.ts'

const DISPLAY_KEY = 'ferrospot.display'
const LOOKUP_HOSTS = /qrz\.com|hamqth\.com|radioid\.net/
const LABEL = /^QRZ profile for [A-Z0-9]+, opens in a new tab$/

/** Fail the test if the page asks a lookup site for anything. */
function noLookupRequests(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (r) => {
    if (LOOKUP_HOSTS.test(new URL(r.url()).hostname)) seen.push(r.url())
  })
  return seen
}

function lookupOff(page: Page) {
  return page.addInitScript((k) => localStorage.setItem(k, JSON.stringify({ lookup: 'off' })), DISPLAY_KEY)
}

test.describe('callsign lookup links', { annotation: issue(297) }, () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('the Now card links the caller to QRZ, in a new tab with no referrer', async ({ page }) => {
    const requests = noLookupRequests(page)
    await page.goto(`${TARGETS.sim}/`)
    await waitForCalls(page, 1)
    const now = page.getByRole('region', { name: 'Now' }).first()
    // The simulator's N0CALL is a placeholder with no link; the others have one.
    const link = now.getByRole('link', { name: LABEL })
    await expect(link).toBeVisible({ timeout: 60_000 })
    await expect(link).toHaveAttribute('href', /^https:\/\/www\.qrz\.com\/db\/[A-Z0-9]+$/)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    // The dashboard's Activity rows stay quiet: no link in them.
    await expect(page.getByTestId('last-heard').getByRole('link')).toHaveCount(0)
    expect(requests).toEqual([])
  })

  test('Latest per station: one link per station, reached with Tab from its row', async ({ page }) => {
    const requests = noLookupRequests(page)
    await page.goto(`${TARGETS.sim}/activity?view=stations`)
    await waitForActivity(page, 2)
    const withLink = page.locator(ACTIVITY_ROWS).filter({ has: page.getByTestId('lookup-link') }).first()
    await expect(withLink).toBeVisible()
    await withLink.getByRole('button').focus()
    await page.keyboard.press('Tab')
    await expect(withLink.getByRole('link', { name: LABEL })).toBeFocused()
    // Shift+Tab goes back to the row.
    await page.keyboard.press('Shift+Tab')
    await expect(withLink.getByRole('button')).toBeFocused()
    // Not in the full list.
    await page.getByRole('checkbox', { name: 'Latest per station' }).uncheck()
    await expect(page.getByTestId('activity-list').getByRole('link')).toHaveCount(0)
    expect(requests).toEqual([])
  })

  test('the call detail sheet says "Look up on QRZ"', async ({ page }) => {
    await page.goto(`${TARGETS.sim}/activity`)
    await waitForActivity(page, 2)
    await page.locator(ACTIVITY_ROWS).filter({ hasNotText: 'N0CALL' }).first().getByRole('button').click()
    const sheet = page.getByTestId('call-sheet')
    await expect(sheet.getByRole('link', { name: /^Look up on QRZ/ })).toHaveAttribute('href', /qrz\.com\/db\//)
  })

  test('off in the display settings: no links anywhere', async ({ page }) => {
    await lookupOff(page)
    await page.goto(`${TARGETS.sim}/`)
    await waitForCalls(page, 3)
    await expect(page.getByTestId('lookup-link')).toHaveCount(0)
    await page.goto(`${TARGETS.sim}/activity?view=stations`)
    await waitForActivity(page, 2)
    await expect(page.getByTestId('lookup-link')).toHaveCount(0)
    await page.locator(ACTIVITY_ROWS).first().getByRole('button').click()
    await expect(page.getByTestId('call-sheet')).toBeVisible()
    await expect(page.getByTestId('lookup-link')).toHaveCount(0)
  })
})

test.describe('callsign lookup links on a phone', { annotation: issue(297) }, () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('the Now card icon is a 44 px touch target', async ({ page }) => {
    await page.goto(`${TARGETS.sim}/`)
    const link = page.getByRole('region', { name: 'Now' }).first().getByRole('link', { name: LABEL })
    await expect(link).toBeVisible({ timeout: 60_000 })
    // A new call can redraw the Now card between two reads, and boundingBox()
    // is null while the link is detached: poll until a drawn link measures.
    const size = async () => {
      const box = await link.boundingBox()
      return box ? Math.min(box.width, box.height) : 0
    }
    await expect.poll(size).toBeGreaterThanOrEqual(44)
  })
})

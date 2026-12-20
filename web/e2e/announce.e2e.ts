// Announcing new calls to screen readers (#313, docs/ux.md "Announcing new
// calls"), against the busy simulator: with the display setting off (the
// default) the polite live region never gets any text while calls come and
// go; turned on, it says who started a call (callsign spelled out, mode,
// target), at most once per interval and never the timer.
import { expect, test, type Page } from '@playwright/test'
import { issue, TARGETS } from './targets.ts'

const ANNOUNCE_KEY = 'ferrospot.announce'
/** announce.ts ANNOUNCE_INTERVAL_MS. */
const INTERVAL_MS = 10_000

interface Said {
  text: string
  at: number
}

/** Records every text the region is given, and when, from the first paint. */
async function recordAnnouncements(page: Page) {
  await page.addInitScript(() => {
    const said: { text: string; at: number }[] = []
    ;(window as unknown as { __said: typeof said }).__said = said
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="call-announcement"]')?.textContent ?? ''
      if (text && said.at(-1)?.text !== text) said.push({ text, at: performance.now() })
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
}

const said = (page: Page): Promise<Said[]> =>
  page.evaluate(() => (window as unknown as { __said: { text: string; at: number }[] }).__said)

const ANNOTATION = { annotation: issue(313) }

const region = (page: Page) => page.getByTestId('call-announcement')

/** "A B 0 S I M on DMR, TG 91", or with ", and 2 more calls". */
const SHAPE = /^(\S )*\S on [\w-]+(, [^,]+?)?(, and \d+ more calls?)?$/
/** The on-air timer or a duration: never announced. */
const TIMER = /\d+:\d\d|\d+(\.\d+)? ?s\b/

test.describe('announcing new calls', () => {
  test('off by default: nothing is announced while calls come and go, until it is turned on', ANNOTATION, async ({
    page,
  }) => {
    await recordAnnouncements(page)
    await page.goto(TARGETS.sim)
    await expect(region(page)).toHaveAttribute('role', 'status')
    // The simulator starts several calls in this time (UX_SIM_SPEED 8).
    await page.waitForTimeout(INTERVAL_MS + 5_000)
    expect(await said(page)).toEqual([])
    await expect(region(page)).toHaveText('')

    // The same page with the setting turned on speaks: so the silence was
    // the setting's, not a quiet simulator.
    await page.getByTestId('display-settings').first().click()
    const box = page.getByRole('checkbox', { name: 'Announce new calls' })
    await expect(box).not.toBeChecked()
    await box.check()
    expect(await page.evaluate((k) => localStorage.getItem(k), ANNOUNCE_KEY)).toBe('on')
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await said(page)).length, { timeout: 45_000, intervals: [500] }).toBeGreaterThan(0)
    expect((await said(page))[0]!.text).toMatch(SHAPE)
  })

  test('on: the caller spelled out, the mode and the target, at most once per interval', ANNOTATION, async ({
    page,
  }) => {
    await recordAnnouncements(page)
    await page.addInitScript((k) => localStorage.setItem(k, 'on'), ANNOUNCE_KEY)
    await page.goto(TARGETS.sim)
    await expect.poll(async () => (await said(page)).length, { timeout: 60_000, intervals: [500] }).toBeGreaterThan(1)
    const all = await said(page)
    for (const { text } of all) {
      expect(text).toMatch(SHAPE)
      expect(text).not.toMatch(TIMER)
    }
    for (let i = 1; i < all.length; i++) expect(all[i]!.at - all[i - 1]!.at).toBeGreaterThanOrEqual(INTERVAL_MS - 250)
    // The region empties again between announcements (nothing stale to find).
    await expect(region(page)).toHaveText('', { timeout: INTERVAL_MS })
  })
})

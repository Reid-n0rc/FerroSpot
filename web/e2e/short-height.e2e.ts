// The short class (#713): below 1024 px wide and at most 500 px tall (a phone
// held sideways, an 800 x 480 panel, a desktop zoomed to 400 %) the pager has
// one column of cards at their natural height. No card is clipped or scrolls
// inside itself, the document scrolls, a swipe still turns the page, and the
// rail scrolls so its last items stay in reach. No toolbar or dots row: the
// status bar's page button turns the pages and starts Edit layout.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { BUDGETS } from './budgets.ts'
import { AXE_GAPS } from './gaps.ts'
import { triage } from './lib/axe.ts'
import { issue, TARGETS } from './targets.ts'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']

/** A finger dragging from (x, y) by (dx, dy) px (real touch input through CDP). */
async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  const cdp = await page.context().newCDPSession(page)
  const at = (i: number) => [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
  for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

/** The page shown: its cards, their columns, how much any of them hides, and
 * how the document and the pager compare. */
const shown = (page: Page) =>
  page.evaluate(() => {
    const current = document.querySelector<HTMLElement>('.pager-page:not([inert])')!
    const slots = [...current.querySelectorAll<HTMLElement>(':scope > [data-card]')]
    const hidden = (el: Element | null) => (el ? el.scrollHeight - el.clientHeight : 0)
    const doc = document.scrollingElement!
    const pad = (sel: string) => parseFloat(getComputedStyle(document.querySelector(sel)!).paddingBottom)
    const pager = document.querySelector('.pager')!.getBoundingClientRect()
    return {
      short: document.querySelector('.dashboard')!.hasAttribute('data-short'),
      page: [...document.querySelectorAll('.pager-page')].indexOf(current),
      cards: slots.map((s) => s.dataset.card),
      columns: new Set(slots.map((s) => Math.round(s.getBoundingClientRect().left))).size,
      // A folded tile (System health's) hides its body by design.
      clipped: Math.max(
        0,
        ...slots
          .filter((s) => !s.querySelector('.tile[data-collapsed]'))
          .map((s) => Math.max(hidden(s), hidden(s.querySelector('.card')), hidden(s.querySelector('.tile-body-inner')))),
      ),
      regions: document.querySelectorAll('.pager-page .tile-body-inner[role="region"]').length,
      // Nothing to scroll into under the page shown but main's padding and
      // a phone's tab bar (#713 line 9); the app is at least a screen tall.
      spare:
        doc.scrollHeight -
        Math.max(
          Math.ceil(document.querySelector('.app')!.getBoundingClientRect().top + scrollY + innerHeight),
          Math.ceil(pager.bottom + scrollY + pad('main') + pad('.app')),
        ),
      sideways: doc.scrollWidth - doc.clientWidth,
    }
  })

/** The page button's menu: opens it and goes to the page named `name`. */
async function goTo(page: Page, name: RegExp | string) {
  await page.getByTestId('page-button').click()
  await page.getByRole('menuitemradio', { name }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** How many pages the page button counts ("2 / 5"). */
const pageCount = async (page: Page) => Number((await page.getByTestId('page-button').locator('.pill').textContent())!.split('/')[1])

const SHORT = [
  { name: 'phone sideways 844x390', viewport: { width: 844, height: 390 }, touch: true },
  { name: 'panel 800x480', viewport: { width: 800, height: 480 }, touch: false },
  { name: 'zoomed desktop 320x256', viewport: { width: 320, height: 256 }, touch: true },
] as const

for (const d of SHORT) {
  test.describe(`${d.name}: the short class`, () => {
    test.use({ viewport: d.viewport, hasTouch: d.touch, isMobile: d.touch })

    test('one column, every card whole, the document scrolls', { annotation: issue(713) }, async ({ page }) => {
      await page.goto(TARGETS.sim + '/')
      await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
      // Every page, from the page button (live data may pack the pages again meanwhile).
      for (let p = 0; p < 12; p++) {
        if (p > 0) {
          if (p >= (await pageCount(page))) break
          await page.getByTestId('page-button').click()
          await page.getByRole('menuitemradio').nth(p).click()
          await expect.poll(async () => (await shown(page)).page).toBe(p)
        }
        // A lazy card (Satellites) may still be drawing into its slot.
        await expect.poll(async () => (await shown(page)).clipped, `page ${p}`).toBeLessThanOrEqual(1)
        const s = await shown(page)
        expect(s.short).toBe(true)
        expect(s.columns, `page ${p}`).toBe(1)
        expect(s.cards.length, `page ${p}`).toBeGreaterThan(0)
        expect(s.regions).toBe(0)
        expect(s.spare, `page ${p}`).toBeLessThanOrEqual(0)
        // Reflow (WCAG 1.4.10): only a table scrolls sideways, in its own
        // region (once the page's scroll has settled).
        await expect.poll(async () => (await shown(page)).sideways, `page ${p}`).toBeLessThanOrEqual(0)
        // A page turned to starts at its top, under the bar.
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document.querySelector('.pager')!.getBoundingClientRect().top -
                document.querySelector('.status-bar')!.getBoundingClientRect().bottom,
            ),
          )
          .toBeGreaterThanOrEqual(-1)
      }
      // The first card is taller than the screen at these sizes: the document scrolls.
      await page.getByTestId('page-button').click()
      await page.getByRole('menuitemradio').first().click()
      expect(await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight)).toBe(true)
    })

  })
}


test.describe('phone sideways 844x390: swiping and the rail', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })

  test('a swipe turns the page and is remembered; a scroll down never does', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    const box = (await page.getByTestId('pager').boundingBox())!
    await drag(page, box.x + box.width / 2, 250, 0, -150)
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
    expect((await shown(page)).page).toBe(0)
    await drag(page, box.x + box.width * 0.8, 250, -box.width * 0.6, 0)
    await expect.poll(async () => (await shown(page)).page).toBe(1)
    // The new page starts under the bar.
    await expect.poll(() => page.evaluate(() => Math.round(document.querySelector('.pager')!.getBoundingClientRect().top))).toBe(48)
    await page.reload()
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    await expect.poll(async () => (await shown(page)).page).toBe(1)
  })

  test('keeps focus clear of the sticky bar while tabbing through a page', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    await goTo(page, /^Activity/)
    await page.locator('.pager-page:not([inert]) [data-card="activity"] button').first().focus()
    for (let i = 0; i < 12; i++) {
      const covered = await page.evaluate(() => {
        const el = document.activeElement
        if (!el?.closest('.pager-page')) return false
        return el.getBoundingClientRect().top < document.querySelector('.status-bar')!.getBoundingClientRect().bottom
      })
      expect(covered, `Tab ${i}`).toBe(false)
      await page.keyboard.press('Tab')
    }
  })

  test('axe is clean', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    const { violations } = await new AxeBuilder({ page }).options({ rules: { 'target-size': { enabled: true } } }).withTags(WCAG).analyze()
    expect(triage(violations, BUDGETS.a11yFailImpacts, AXE_GAPS).fresh).toEqual([])
  })
})

test.describe('740x360: the rail scrolls', () => {
  test.use({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true })

  test('keeps Sign out and Appearance in reach, 64 px wide', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    const rail = page.locator('.sidebar')
    await expect(rail).toHaveAttribute('data-scroll', '')
    expect(Math.round((await rail.boundingBox())!.width)).toBe(64)
    for (const name of [/^Settings/, /^Display settings/, /^About/, /^Sign out/, /^Appearance/]) {
      const item = rail.getByRole('link', { name }).or(rail.getByRole('button', { name }))
      await item.first().scrollIntoViewIfNeeded()
      const b = (await item.first().boundingBox())!
      expect(b.y + b.height, `${name}`).toBeLessThanOrEqual(360 + 0.5)
    }
    // The document is no taller than the page because of the rail.
    expect(await page.evaluate(() => document.querySelector('.sidebar')!.getBoundingClientRect().height)).toBeLessThanOrEqual(360)
  })
})

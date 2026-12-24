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
  { name: 'zoomed desktop 320x256', viewport: { width: 320, height: 256 }, touch: true, wide523: true },
] as const

/** Turns every page from the page button, running `check` on each (live data
 * may pack the pages again meanwhile). */
async function eachPage(page: Page, check: (p: number) => Promise<void>) {
  for (let p = 0; p < 12; p++) {
    if (p > 0) {
      if (p >= (await pageCount(page))) break
      await page.getByTestId('page-button').click()
      await page.getByRole('menuitemradio').nth(p).click()
      await expect.poll(async () => (await shown(page)).page).toBe(p)
    }
    await check(p)
  }
}

/** Reflow (WCAG 1.4.10): only a table scrolls sideways, in its own region
 * (once the page's scroll has settled). */
const noSideways = (page: Page, p: number) =>
  expect.poll(async () => (await shown(page)).sideways, `page ${p}`).toBeLessThanOrEqual(0)

for (const d of SHORT) {
  test.describe(`${d.name}: the short class`, () => {
    test.use({ viewport: d.viewport, hasTouch: d.touch, isMobile: d.touch })

    test('one column, every card whole, the document scrolls', { annotation: issue(713) }, async ({ page }) => {
      await page.goto(TARGETS.sim + '/')
      await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
      await eachPage(page, async (p) => {
        // A lazy card (Satellites) may still be drawing into its slot.
        await expect.poll(async () => (await shown(page)).clipped, `page ${p}`).toBeLessThanOrEqual(1)
        const s = await shown(page)
        expect(s.short).toBe(true)
        expect(s.columns, `page ${p}`).toBe(1)
        expect(s.cards.length, `page ${p}`).toBeGreaterThan(0)
        expect(s.regions).toBe(0)
        expect(s.spare, `page ${p}`).toBeLessThanOrEqual(0)
        // 320 x 256 has its own known-broken test below (#523).
        if (!('wide523' in d)) await noSideways(page, p)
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
      })
      // The first card is taller than the screen at these sizes: the document scrolls.
      await page.getByTestId('page-button').click()
      await page.getByRole('menuitemradio').first().click()
      expect(await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight)).toBe(true)
    })

    test('no toolbar or dots row: the first card starts 8 px under the bar', { annotation: issue(713) }, async ({ page }) => {
      await page.goto(TARGETS.sim + '/')
      await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
      await expect(page.locator('.pager-nav')).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toHaveCount(1)
      const under = (sel: string) =>
        page.evaluate(
          (sel) =>
            Math.round(
              document.querySelector(sel)!.getBoundingClientRect().top -
                document.querySelector('.status-bar')!.getBoundingClientRect().bottom,
            ),
          sel,
        )
      // The page 8 px under the bar; its card inside the 1 px that keeps focus rings on the page.
      expect(await under('.pager-page:not([inert])')).toBe(8)
      expect(await under('.pager-page:not([inert]) > [data-card]')).toBe(9)
    })

    test('every bar control and menu row is a big enough target', { annotation: issue(713) }, async ({ page }) => {
      await page.goto(TARGETS.sim + '/')
      await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
      // A coarse pointer gets 44 px; a fine one at least the existing 36 px.
      const floor = d.touch ? 44 : 36
      await page.getByTestId('page-button').click()
      const sizes = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.status-bar :is(button, a), [role="menu"] [role^="menuitem"]')]
          .filter((el) => el.getClientRects().length > 0 && !el.closest('[hidden]'))
          .map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent, ...el.getBoundingClientRect().toJSON() })),
      )
      expect(sizes.length).toBeGreaterThan(3)
      for (const s of sizes) {
        expect(Math.round(s.height), s.name).toBeGreaterThanOrEqual(floor)
        expect(Math.round(s.width), s.name).toBeGreaterThanOrEqual(floor)
      }
      const rows = await page.getByRole('menu').locator('[role^="menuitem"]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))
      rows.forEach((h) => expect(Math.round(h)).toBe(44))
    })
  })
}

for (const scheme of ['dark', 'light'] as const) {
  for (const viewport of [{ width: 844, height: 390 }, { width: 800, height: 480 }]) {
    test.describe(`${viewport.width}x${viewport.height} ${scheme}: axe`, () => {
      test.use({ viewport, colorScheme: scheme })

      test('is clean with the page menu closed and open', { annotation: issue(713) }, async ({ page }) => {
        await page.goto(TARGETS.sim + '/')
        await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
        const scan = async () => {
          const { violations } = await new AxeBuilder({ page }).options({ rules: { 'target-size': { enabled: true } } }).withTags(WCAG).analyze()
          return triage(violations, BUDGETS.a11yFailImpacts, AXE_GAPS).fresh
        }
        expect(await scan()).toEqual([])
        await page.getByTestId('page-button').click()
        await expect(page.getByRole('menu')).toBeVisible()
        expect(await scan()).toEqual([])
      })
    })
  }
}

test.describe('phone sideways 844x390: the page button', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })

  test('turns the page from its menu and gives the focus back', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    const button = page.getByTestId('page-button')
    await expect(button).toHaveAttribute('aria-haspopup', 'menu')
    await expect(button).toHaveAccessibleName(/^Page 1 of \d+: Now$/)
    await expect(button.locator('.pill')).toHaveText(/^1 \/ \d+$/)
    await button.click()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('menuitemradio', { name: 'Now' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('menuitemradio', { name: 'Now' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(button).toBeFocused()
    await expect(button).toHaveAccessibleName(/^Page 2 of \d+: Activity$/)
    await expect.poll(async () => (await shown(page)).page).toBe(1)
    // Escape and a tap outside change nothing.
    await button.click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(button).toBeFocused()
    await button.click()
    await page.mouse.click(400, 300)
    await expect(page.getByRole('menu')).toHaveCount(0)
    expect((await shown(page)).page).toBe(1)
  })

  test('Edit layout puts Done in the bar, and Done the page button back', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    await page.getByTestId('page-button').click()
    await page.getByRole('menuitem', { name: 'Edit layout' }).click()
    const done = page.locator('.status-bar').getByRole('button', { name: 'Done' })
    await expect(done).toBeFocused()
    await expect(done).not.toHaveAttribute('aria-pressed')
    await expect(page.getByTestId('page-button')).toHaveCount(0)
    // One list, one column: every card on the one page, Move up and down, Hide.
    await expect(page.locator('.pager-page')).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Move Now down' })).toBeVisible()
    await expect(page.getByRole('button', { name: /to the next page/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Reset layout' })).toBeVisible()
    const lefts = await page.locator('.pager-page > [data-card]').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().left))).size)
    expect(lefts).toBe(1)
    await done.click()
    await expect(page.getByTestId('page-button')).toBeFocused()
  })

  test('Tab goes from the health pill to the page button, then Search', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    await page.getByTestId('health-pill').focus()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('page-button')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Search, Ctrl K' })).toBeFocused()
  })
})

test.describe('phone sideways 844x390, reduced motion', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })

  test('the menu opens and the page turns without animation', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    await page.getByTestId('page-button').click()
    const motion = await page.getByRole('menu').evaluate((el) => {
      const cs = getComputedStyle(el)
      return { transition: cs.transitionDuration, animation: cs.animationName }
    })
    expect(motion).toEqual({ transition: '0s', animation: 'none' })
    await page.getByRole('menuitemradio').nth(1).click()
    // At once: already at the new page's place in the very next frame.
    const at = await page.evaluate(() => {
      const track = document.querySelector<HTMLElement>('.pager-track')!
      return Math.round(track.scrollLeft / track.clientWidth)
    })
    expect(at).toBe(1)
  })
})

test.describe('the page button above 500 px tall', () => {
  test.use({ viewport: { width: 844, height: 600 }, hasTouch: true, isMobile: true })

  test('is not there; the dots and the pencil stay', { annotation: issue(713) }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    await expect(page.getByTestId('page-button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Edit layout' })).toBeVisible()
    await expect(page.getByRole('tablist', { name: 'Dashboard pages' })).toBeVisible()
  })
})

test.describe('zoomed desktop 320x256: reflow', () => {
  test.use({ viewport: { width: 320, height: 256 }, hasTouch: true, isMobile: true })

  // Known broken (#523): a one-frame overflow widens Chrome's phone layout
  // viewport, and the fixed tab bar then holds it wide, so the document
  // scrolls sideways. A bug already on main, not in the short class.
  test.fixme('nothing but a table scrolls sideways', { annotation: [issue(713), issue(523)] }, async ({ page }) => {
    await page.goto(TARGETS.sim + '/')
    await expect(page.locator('.pager[data-packed]')).toHaveCount(1)
    await eachPage(page, (p) => noSideways(page, p))
  })
})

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

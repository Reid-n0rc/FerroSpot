// The rusty duck easter egg (#334, docs/ux.md "Easter eggs"). Off under
// automation, so every other test sees the same pages; here the test hook
// (`window.__ferrospotDuck`) brings it in quickly.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { BUDGETS } from './budgets.ts'
import { AXE_GAPS } from './gaps.ts'
import { triage } from './lib/axe.ts'
import { unnamed } from './lib/names.ts'
import { issue, TARGETS } from './targets.ts'

const NAME = 'Rubber duck antenna. Quack!'
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']

/** Count quacks (each resumes the shared context once) and the sounds they
 * start (headless Chromium plays to no device). */
function countQuacks(page: Page) {
  return page.addInitScript(() => {
    const w = window as unknown as { __quacks: number; __notes: number; AudioContext: typeof AudioContext }
    w.__quacks = 0
    w.__notes = 0
    const Real = w.AudioContext
    w.AudioContext = class extends Real {
      override resume() {
        w.__quacks++
        return super.resume()
      }
      // The recording plays from a buffer source; the synthesis, oscillators.
      override createBufferSource() {
        const o = super.createBufferSource()
        const start = o.start.bind(o)
        o.start = (when?: number) => {
          w.__notes++
          start(when)
        }
        return o
      }
    }
  })
}

/** Content (text, controls, landmarks) the duck's box overlaps. */
function overlaps(page: Page) {
  return page.evaluate(() => {
    const duck = document.querySelector('[data-testid="duck"]')!
    const d = duck.getBoundingClientRect()
    const sel = 'a, button, input, select, textarea, h1, h2, h3, p, li, img, svg, nav, aside, header, section, [role="status"]'
    return [...document.querySelectorAll(sel)]
      .filter((el) => !duck.contains(el))
      .filter((el) => {
        const r = el.getBoundingClientRect()
        const drawn = r.width > 0 && r.height > 0
        // Sections are boxes around content: only their drawn part counts,
        // which the other selectors cover; a section is checked when it has
        // a background (a card).
        if (el.tagName === 'SECTION' && getComputedStyle(el).backgroundColor.endsWith(', 0)')) return false
        return drawn && r.left < d.right && r.right > d.left && r.top < d.bottom && r.bottom > d.top
      })
      .map((el) => el.outerHTML.slice(0, 80))
  })
}

test.describe('rusty duck', { annotation: issue(334) }, () => {
  test.use({ viewport: { width: 1600, height: 900 } })

  test('stays away under automation unless forced', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as unknown as { __ferrospotDuck: object }).__ferrospotDuck = { timing: { first: 0 } }
    })
    await page.goto(`${TARGETS.sim}/about`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForTimeout(5_000)
    await expect(page.getByTestId('duck')).toHaveCount(0)
  })

  test('?duck=now brings it in at once, and only then fetches the recorded quack (#369)', async ({ page }) => {
    const asked: string[] = []
    page.on('request', (r) => {
      if (/\/assets\/quack-[\w-]+\.mp3$/.test(r.url())) asked.push(r.url())
    })
    await page.goto(`${TARGETS.sim}/about?duck=now`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // Not with the page: the first load stays as it was.
    expect(asked).toEqual([])
    await expect(page.getByRole('button', { name: NAME })).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => asked.length).toBe(1)
  })

  test('appears in empty space, is accessible, leaves, and quacks when clicked', async ({ page }) => {
    await countQuacks(page)
    await page.addInitScript(() => {
      ;(window as unknown as { __ferrospotDuck: object }).__ferrospotDuck = {
        force: true,
        timing: { first: 500, show: [4_000, 4_000], gap: [1_000, 1_000] },
      }
    })
    await page.goto(`${TARGETS.sim}/about`)
    const duck = page.getByRole('button', { name: NAME })
    await expect(duck).toBeVisible({ timeout: 15_000 })

    // Inside main, over nothing, at least 24 px, last in main's DOM order.
    expect(await overlaps(page), 'content under the duck').toEqual([])
    const box = (await duck.boundingBox())!
    const main = (await page.locator('main').boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(24)
    expect(box.height).toBeGreaterThanOrEqual(24)
    // Sized for a wide window (#369): 2rem + 2.5vw, capped at 68 px.
    // (Its layout size: the arrival wiggle transforms the box.)
    expect(await duck.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight])).toEqual([68, 68])
    expect(box.x).toBeGreaterThanOrEqual(main.x)
    expect(box.y).toBeGreaterThanOrEqual(main.y)
    expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width)
    expect(box.y + box.height).toBeLessThanOrEqual(main.y + main.height)
    expect(await page.evaluate(() => document.querySelector('main')!.lastElementChild?.getAttribute('data-testid'))).toBe('duck')
    // It never takes focus, and the page doesn't move.
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).not.toBe('duck')
    expect(await page.evaluate(() => document.querySelector('main')!.scrollTop)).toBe(0)

    // Accessibility (decision 54): every axe rule at every impact, target size included.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))))
    const violations = (
      await new AxeBuilder({ page }).options({ rules: { 'target-size': { enabled: true } } }).withTags(WCAG).analyze()
    ).violations
    expect(triage(violations, BUDGETS.a11yFailImpacts, AXE_GAPS).fresh).toEqual([])
    expect(unnamed(await page.locator('body').ariaSnapshot()).map((m) => m.line)).toEqual([])

    // No sound unless clicked; it leaves by itself after its time.
    expect(await page.evaluate(() => (window as unknown as { __quacks: number }).__quacks)).toBe(0)
    await expect(duck).toHaveCount(0, { timeout: 10_000 })

    // The next visit: a click quacks once and the duck hops away.
    await expect(duck).toBeVisible({ timeout: 15_000 })
    await duck.click()
    await expect(duck).toHaveCount(0, { timeout: 2_000 })
    expect(await page.evaluate(() => (window as unknown as { __quacks: number }).__quacks)).toBe(1)
    expect(await page.evaluate(() => (window as unknown as { __notes: number }).__notes)).toBeGreaterThan(0)
  })
})

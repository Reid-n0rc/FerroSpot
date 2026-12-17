// Accessibility: axe-core on every route in light and dark mode, plus the
// first-start and invalid-config states; keyboard reach, operation and
// visible focus.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { BUDGETS } from './budgets.ts'
import { openRoute, report, waitForCalls } from './lib/browser.ts'
import { ROUTES, type Route } from './routes.ts'
import { TARGETS } from './targets.ts'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

async function axe(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(WCAG).analyze()
  const failing = result.violations.filter((v) =>
    (BUDGETS.a11yFailImpacts as readonly string[]).includes(v.impact ?? ''),
  )
  report('axe violations (all impacts)', result.violations.length)
  for (const v of result.violations) {
    test.info().annotations.push({
      type: `axe ${v.impact}`,
      description: `${v.id}: ${v.help} (${v.nodes.length} element(s)) ${v.helpUrl}`,
    })
  }
  const summary = failing.map(
    (v) =>
      `${v.impact} ${v.id}: ${v.help}\n  ${v.nodes.map((n) => n.target.join(' ')).join('\n  ')}`,
  )
  expect(summary, 'serious or critical axe violations').toEqual([])
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe, ${scheme} mode`, () => {
    test.use({ colorScheme: scheme })
    for (const route of ROUTES) {
      test(`${route.name} (${route.path})`, async ({ page }) => {
        await openRoute(page, TARGETS.sim, route)
        if (route.path === '/') await waitForCalls(page, 3)
        await axe(page)
      })
    }
    test('first start (no config)', async ({ page }) => {
      await page.goto(TARGETS.fresh)
      await expect(page.getByTestId('config')).toHaveAttribute('aria-busy', 'false')
      await axe(page)
    })
    test('invalid config', async ({ page }) => {
      await page.goto(TARGETS.invalid)
      await expect(page.getByTestId('config')).toHaveAttribute('aria-busy', 'false')
      await axe(page)
    })
  })
}

/** Every element a keyboard user should be able to reach, by a stable key. */
async function focusables(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const sel =
      'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
    return [...document.querySelectorAll<HTMLElement>(sel)]
      .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
      .map((el) => el.outerHTML.slice(0, 120))
  })
}

/** The focused element and whether it shows a visible focus indicator. */
async function focused(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return { key: '', visible: false }
    const s = getComputedStyle(el)
    const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0
    const ring = s.boxShadow !== 'none'
    return { key: el.outerHTML.slice(0, 120), visible: outline || ring }
  })
}

async function tabThrough(page: Page, route: Route) {
  const want = await focusables(page)
  const reached = new Set<string>()
  const invisible: string[] = []
  for (let i = 0; i < want.length + 5; i++) {
    await page.keyboard.press('Tab')
    const f = await focused(page)
    if (!f.key) continue
    if (!f.visible) invisible.push(f.key)
    reached.add(f.key)
  }
  report(`${route.name}: focusable elements`, want.length)
  expect(
    want.filter((k) => !reached.has(k)),
    'not reachable with Tab',
  ).toEqual([])
  expect(invisible, 'focused without a visible focus indicator').toEqual([])
}

test.describe('keyboard', () => {
  for (const route of ROUTES) {
    test(`${route.name} (${route.path}): every control is reachable with visible focus`, async ({
      page,
    }) => {
      await openRoute(page, TARGETS.sim, route)
      if (route.path === '/') await waitForCalls(page, 3)
      await tabThrough(page, route)
    })
  }

  test('the System card opens and closes with the keyboard', async ({ page }) => {
    await page.goto(TARGETS.sim)
    const details = page.getByTestId('system').locator('details')
    await details.locator('summary').focus()
    const isOpen = () => details.evaluate((d) => (d as HTMLDetailsElement).open)
    const before = await isOpen()
    await page.keyboard.press('Enter')
    await expect.poll(isOpen).toBe(!before)
    await page.keyboard.press('Space')
    await expect.poll(isOpen).toBe(before)
  })

  test('the last-heard table scrolls sideways with the keyboard on a phone', async ({ page }) => {
    await page.setViewportSize({ width: BUDGETS.device.narrowWidthPx, height: 740 })
    await page.goto(TARGETS.sim)
    await waitForCalls(page, 3)
    // The scrollable table, not its section (both are regions named "Last heard").
    const region = page.getByRole('region', { name: 'Last heard' }).and(page.locator('[tabindex="0"]'))
    await region.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
  })
})

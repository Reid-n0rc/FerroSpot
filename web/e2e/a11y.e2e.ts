// Accessibility: axe-core on every route in light and dark mode, plus the
// first-start and invalid-config states; keyboard reach, operation and
// visible focus.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { BUDGETS } from './budgets.ts'
import { AXE_GAPS } from './gaps.ts'
import { triage } from './lib/axe.ts'
import { CALL_ROWS, openRoute, report, waitForCalls } from './lib/browser.ts'
import { ROUTES, type Route } from './routes.ts'
import { issue, TARGETS } from './targets.ts'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/** Let opening animations (a sheet fading in, ≤ 200 ms) end, so contrast is
 * measured on what people read, not on a half-transparent first frame.
 * Endless ones (the on-air pulse) are left running. */
async function animationsDone(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  )
}

async function analyze(page: Page) {
  await animationsDone(page)
  return (await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations
}

/** Fail on serious or critical axe findings that are not a known gap;
 * `soft` checks every step before failing. */
async function axe(page: Page, { soft = false } = {}) {
  const violations = await analyze(page)
  report('axe violations (all impacts)', violations.length)
  for (const v of violations) {
    test.info().annotations.push({
      type: `axe ${v.impact}`,
      description: `${v.id}: ${v.help} (${v.nodes.length} element(s)) ${v.helpUrl}`,
    })
  }
  const { fresh, known } = triage(violations, BUDGETS.a11yFailImpacts, AXE_GAPS)
  for (const g of known) {
    test.info().annotations.push({
      type: 'axe known gap',
      description: `${g.rule} on ${g.target}: https://github.com/gx1400/FerroSpot/issues/${g.issue}`,
    })
  }
  const check = soft ? expect.soft : expect
  check(fresh, 'serious or critical axe violations').toEqual([])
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

  test('a call opens its details with Enter and Escape closes them', async ({ page }) => {
    await page.goto(TARGETS.sim)
    await waitForCalls(page, 3)
    const row = page.locator(`${CALL_ROWS} button`).nth(1)
    await row.focus()
    await page.keyboard.press('Enter')
    const sheet = page.getByRole('dialog')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('term').first()).toBeVisible()
    await axe(page)
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    // Focus goes back where it was, so a keyboard user keeps their place.
    await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe('call-row')
  })

  test('the command palette opens with Ctrl+K and goes to a page with Enter', async ({ page }) => {
    await page.goto(TARGETS.sim)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard')
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    await expect(palette.getByRole('combobox')).toBeFocused()
    await axe(page)
    await page.keyboard.type('system')
    await page.keyboard.press('Enter')
    await expect(palette).toBeHidden()
    await expect(page).toHaveURL(/\/system$/)
    // In-app navigation moves focus to the new page's heading.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('System')
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
    // Escape closes it without going anywhere.
    await page.keyboard.press('Control+k')
    await expect(palette).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(palette).toBeHidden()
    await expect(page).toHaveURL(/\/system$/)
  })

  test('the dashboard pages on a phone switch with the arrow keys', async ({ page }) => {
    await page.setViewportSize({ width: BUDGETS.device.narrowWidthPx, height: 740 })
    await page.goto(TARGETS.sim)
    await waitForCalls(page, 1)
    const tabs = page.getByRole('tablist', { name: 'Dashboard pages' }).getByRole('tab')
    expect(await tabs.count(), 'more than one dashboard page').toBeGreaterThan(1)
    await tabs.first().focus()
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(tabs.nth(1)).toBeFocused()
    // The page shown is the one selected, and nothing else is reachable.
    await expect(page.locator('#dash-page-1')).toBeInViewport()
    await expect(page.locator('#dash-page-0')).toHaveAttribute('inert', '')
    await page.keyboard.press('ArrowLeft')
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('#dash-page-0')).toBeInViewport()
  })
})

// The route checks above open each page at desktop size; the phone dashboard
// is a different layout (curated, paged cards), so it gets its own.
test.describe(`axe, dashboard on a ${BUDGETS.device.narrowWidthPx} px phone`, () => {
  test.use({ viewport: { width: BUDGETS.device.narrowWidthPx, height: 740 } })
  for (const scheme of ['light', 'dark'] as const) {
    test(`every page, ${scheme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(TARGETS.sim)
      await waitForCalls(page, 1)
      const tabs = page.getByRole('tablist', { name: 'Dashboard pages' }).getByRole('tab')
      const n = await tabs.count()
      for (let i = 0; i < n; i++) {
        await tabs.nth(i).click()
        await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true')
        await expect(page.locator(`#dash-page-${i}`)).toBeInViewport()
        await test.step(`page ${i + 1} of ${n}`, () => axe(page, { soft: true }))
      }
    })
  }
})

// A known gap that no longer shows is fixed: remove it from AXE_GAPS so the
// check covers those elements again.
test.describe('known axe gaps are still open', () => {
  for (const gap of AXE_GAPS) {
    test(`#${gap.issue}: ${gap.rule} on ${gap.path}`, { annotation: issue(gap.issue) }, async ({
      page,
    }) => {
      if (gap.width) await page.setViewportSize({ width: gap.width, height: 740 })
      await page.goto(TARGETS.sim + gap.path)
      if (gap.path === '/') await waitForCalls(page, 1)
      const { known } = triage(await analyze(page), BUDGETS.a11yFailImpacts, AXE_GAPS)
      expect(known, `#${gap.issue} looks fixed: remove it from AXE_GAPS in e2e/gaps.ts`).toContain(gap)
    })
  }
})

// Activity page on a phone (decision 70): the filters other than the
// callsign search fold behind *Filters*, so the first calls are on screen
// without scrolling, and a link that brings filters opens them.
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { ACTIVITY_ROWS, waitForActivity } from './lib/browser.ts'
import { TARGETS } from './targets.ts'

/** Every WCAG 2.x level A and AA rule, as a11y.e2e.ts runs them. */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']

test.describe('Activity page on a phone', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true })

  test('the first calls show without scrolling; Filters opens the rest', async ({ page }) => {
    await page.goto(`${TARGETS.sim}/activity`)
    await waitForActivity(page, 1)
    await expect(page.locator(ACTIVITY_ROWS).first()).toBeInViewport()
    const toggle = page.getByRole('button', { name: 'Filters', exact: true })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByLabel('Mode')).toBeHidden()
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByLabel('Mode')).toBeVisible()
    await page.getByRole('button', { name: 'RF', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Filters (1)' })).toBeVisible()
  })

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe with the filters folded and open, ${scheme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(`${TARGETS.sim}/activity`)
      await waitForActivity(page, 1)
      const scan = async () =>
        (await new AxeBuilder({ page }).options({ rules: { 'target-size': { enabled: true } } }).withTags(WCAG).analyze())
          .violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
      expect(await scan(), 'folded').toEqual([])
      await page.getByRole('button', { name: 'Filters', exact: true }).click()
      await expect(page.getByLabel('Mode')).toBeVisible()
      expect(await scan(), 'open').toEqual([])
    })
  }

  test('a link with filters opens them', async ({ page }) => {
    await page.goto(`${TARGETS.sim}/activity?view=stations`)
    await waitForActivity(page, 1)
    await expect(page.getByRole('button', { name: 'Filters (1)' })).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('checkbox', { name: 'Latest per station' })).toBeChecked()
  })
})

// Key user flows, end to end against the real image. A flow today's UI cannot
// do is `test.fixme` with its issue (gaps.ts); the body says what passing means.
import { expect, test } from '@playwright/test'
import { plainLanguageProblems } from '../src/plain-language.ts'
import { BUDGETS } from './budgets.ts'
import { GAPS } from './gaps.ts'
import { openRoute, waitForCalls } from './lib/browser.ts'
import { startProxy } from './lib/proxy.ts'
import { ROUTES } from './routes.ts'
import { hostPort, issue, TARGETS } from './targets.ts'

test.describe('first start with no config', () => {
  test('the dashboard loads and reports that nothing is configured', async ({ page }) => {
    await page.goto(TARGETS.fresh)
    await expect(page.getByTestId('config')).toContainText(/not configured/i)
  })

  test.fixme(
    'says what to do next, with a way to do it from this device',
    { annotation: issue(GAPS.firstStart) },
    async ({ page }) => {
      await page.goto(TARGETS.fresh)
      // A prominent call to action, not a row in a folded card.
      const cta = page.getByRole('link', { name: /set up|get started|configure/i }).or(
        page.getByRole('button', { name: /set up|get started|configure/i }),
      )
      await expect(cta.first()).toBeVisible()
      await expect(cta.first()).toBeInViewport()
    },
  )
})

test.describe('applying a config', () => {
  test.fixme(
    'shows progress and then the result',
    { annotation: issue(GAPS.configEditor) },
    async ({ page }) => {
      await page.goto(`${TARGETS.journey}/config`)
      await page.getByRole('button', { name: /apply/i }).click()
      await expect(page.getByRole('status')).toContainText(/applying|restarting/i)
      await expect(page.getByRole('status')).toContainText(/applied|done|running/i, {
        timeout: 30_000,
      })
    },
  )
})

test.describe('invalid config', () => {
  test('the dashboard flags the config as invalid', async ({ page }) => {
    await page.goto(TARGETS.invalid)
    await expect(page.getByTestId('config')).toContainText(/invalid/i)
  })

  test.fixme(
    'shows the line and column of the mistake and how to fix it',
    { annotation: issue(GAPS.lineColumn) },
    async ({ page }) => {
      await page.goto(TARGETS.invalid)
      const row = page.getByTestId('config')
      await expect(row).toContainText(/line \d+.*column \d+/i)
      const text = (await row.textContent()) ?? ''
      expect(plainLanguageProblems({ text: 'Invalid', detail: text }, { problem: true })).toEqual(
        [],
      )
    },
  )
})

test.describe('lost connection to the Pi', () => {
  test('the dashboard recovers on its own when the Pi is back', async ({ page }) => {
    const proxy = await startProxy(hostPort(TARGETS.sim))
    try {
      await page.goto(`http://127.0.0.1:${proxy.port}/`)
      await waitForCalls(page, 1)
      await expect(page.getByTestId('feed')).toContainText('Live')
      proxy.cut()
      await expect(page.getByTestId('feed')).not.toContainText('Live', { timeout: 15_000 })
      const rowsBefore = await page
        .locator('[data-testid="last-heard"] tbody tr:first-child')
        .textContent()
      proxy.restore()
      await expect(page.getByTestId('feed')).toContainText('Live', { timeout: 30_000 })
      await expect(page.getByTestId('system-summary')).toContainText('All OK')
      // New calls flow again.
      await expect(
        page.locator('[data-testid="last-heard"] tbody tr:first-child'),
      ).not.toHaveText(rowsBefore ?? '', { timeout: 30_000 })
    } finally {
      await proxy.close()
    }
  })

  test.fixme(
    'shows a clear banner at the top of the page while the Pi is unreachable',
    { annotation: issue(GAPS.lostBanner) },
    async ({ page }) => {
      const proxy = await startProxy(hostPort(TARGETS.sim))
      try {
        await page.goto(`http://127.0.0.1:${proxy.port}/`)
        await waitForCalls(page, 1)
        proxy.cut()
        const banner = page.getByRole('alert')
        await expect(banner).toBeVisible({ timeout: 10_000 })
        await expect(banner).toBeInViewport()
        const text = (await banner.textContent()) ?? ''
        expect(plainLanguageProblems({ text }, { problem: true })).toEqual([])
        proxy.restore()
        await expect(banner).toBeHidden({ timeout: 30_000 })
      } finally {
        await proxy.close()
      }
    },
  )
})

test.describe(`${BUDGETS.device.narrowWidthPx} px wide phone`, () => {
  test.use({ viewport: { width: BUDGETS.device.narrowWidthPx, height: 740 } })
  for (const route of ROUTES) {
    test(`${route.name} (${route.path}) does not scroll sideways`, async ({ page }) => {
      await openRoute(page, TARGETS.sim, route)
      if (route.path === '/') await waitForCalls(page, 3)
      const { scroll, width } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        width: document.documentElement.clientWidth,
      }))
      expect(scroll, `page width ${scroll} px in a ${width} px window`).toBeLessThanOrEqual(width)
    })
  }
})
